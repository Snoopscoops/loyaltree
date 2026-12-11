"""Isolated card recovery tests: no production database or email."""
import re
from types import SimpleNamespace
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from backend.join_card_connection import register_join_card_routes
from backend.menu_card_link import read_token

class Query:
    def __init__(self, rows): self.rows=list(rows)
    def select(self,*args): return self
    def eq(self,k,v): self.rows=[r for r in self.rows if r.get(k)==v];return self
    def ilike(self,k,v):
        self.rows=[r for r in self.rows if str(r.get(k,'')).lower()==v.lower()];return self
    def limit(self,n): self.rows=self.rows[:n];return self
    def execute(self): return SimpleNamespace(data=self.rows)

class DB:
    def __init__(self):
        self.rows=[dict(public_id='original-card',name='Member',email='member@example.invalid',business_id=1,program_id=11),
                   dict(public_id='other-program',name='Member',email='member@example.invalid',business_id=1,program_id=12),
                   dict(public_id='other-business',name='Member',email='member@example.invalid',business_id=2,program_id=21)]
        self.challenges={}
    def table(self,name):
        assert name=='customers'
        return Query(self.rows)
    def rpc(self,name,args):
        assert args['p_business'].startswith('join-card-v1:')
        key=(args['p_business'],args['p_customer'])
        old=self.challenges.get(key)
        if name=='menu_contact_issue':
            if old: return SimpleNamespace(execute=lambda:SimpleNamespace(data=False))
            self.challenges[key]=dict(args,used=False,attempts=0)
            return SimpleNamespace(execute=lambda:SimpleNamespace(data=True))
        assert name=='menu_contact_verify'
        ok=False
        if old and not old['used'] and old['attempts']<5 and old['p_challenge']==args['p_challenge']:
            old['attempts']+=1
            ok=old['p_digest']==args['p_digest']
            old['used']=ok
        return SimpleNamespace(execute=lambda:SimpleNamespace(data=ok))

@pytest.fixture
def setup(monkeypatch):
    monkeypatch.setenv('LT_BENEFITS_AUTH_SECRET','isolated-test-secret-never-used-in-production')
    db=DB()
    sent=[]
    businesses={'shop':dict(id=1,public_id='shop',name='Shop',status='ACTIVE'),
                'other':dict(id=2,public_id='other',name='Other',status='ACTIVE')}
    programs={(1,None):dict(id=11,public_id='default'),(1,'special'):dict(id=12,public_id='special'),
              (2,None):dict(id=21,public_id='default')}
    def split(slug):
        a,sep,b=slug.partition('__p__')
        return a,b if sep else None
    app=FastAPI()
    register_join_card_routes(app,db=db,get_business=businesses.get,get_program=lambda bid,program_public_id=None:programs.get((bid,program_public_id)),
        split_slug=split,send_email=lambda email,subject,body:sent.append((email,body)) or True)
    return TestClient(app),db,sent

def path(slug,action=''):
    return f'/api/v1/public/business/{slug}/card'+('/'+action if action else '')
def request(client,slug='shop',email='member@example.invalid'):
    return client.post(path(slug,'request'),json={'email':email})
def code(sent):
    return re.search(r'<strong>([0-9]{6})</strong>',sent[-1][1]).group(1)
def verify(client,challenge,otp,slug='shop'):
    return client.post(path(slug,'verify'),json={'challenge':challenge,'code':otp})

def test_existing_card_and_verified_session_no_insert(setup):
    client,db,sent=setup
    before=list(db.rows)
    req=request(client)
    assert req.status_code==200
    assert req.headers['cache-control']=='private, no-store'
    challenge=req.json()['challenge']
    claims=read_token(challenge,'join_card_challenge')
    assert 'customer_public_id' not in claims and 'code_hash' not in claims
    otp=code(sent)
    wrong='000000' if otp!='000000' else '111111'
    assert verify(client,challenge,wrong).status_code==401
    result=verify(client,challenge,otp)
    assert result.status_code==200,result.text
    data=result.json()
    assert data['customer_public_id']=='original-card'
    assert data['program_public_id']=='default'
    assert verify(client,challenge,otp).status_code==401
    headers={'Authorization':'Bearer '+data['token']}
    assert client.get(path('shop'),headers=headers).json()['customer_public_id']=='original-card'
    assert client.get(path('other'),headers=headers).status_code==401
    assert client.get(path('shop__p__special'),headers=headers).status_code==401
    assert db.rows==before

def test_program_scope_and_cross_business_challenge(setup):
    client,db,sent=setup
    challenge=request(client,'shop__p__special').json()['challenge']
    otp=code(sent)
    assert verify(client,challenge,otp,'shop').status_code==401
    assert verify(client,challenge,otp,'other').status_code==401
    assert verify(client,challenge,otp,'shop__p__special').json()['customer_public_id']=='other-program'

def test_no_card_or_ambiguous_email_does_not_reveal_identity(setup):
    client,db,sent=setup
    missing=request(client,email='missing@example.invalid')
    assert missing.status_code==200 and not sent
    assert set(missing.json())=={'challenge','email_masked','expires_in'}
    db.rows.append(dict(db.rows[0],public_id='duplicate'))
    assert request(client).status_code==200 and not sent

def test_attempt_limit_and_resend_throttle(setup):
    client,db,sent=setup
    challenge=request(client).json()['challenge']
    otp=code(sent)
    wrong='000000' if otp!='000000' else '111111'
    assert request(client).status_code==429
    for _ in range(5): assert verify(client,challenge,wrong).status_code==401
    assert verify(client,challenge,otp).status_code==401

def test_card_changed_after_issue_fails_closed(setup):
    client,db,sent=setup
    challenge=request(client).json()['challenge']
    otp=code(sent)
    db.rows[0]['public_id']='replacement-card'
    assert verify(client,challenge,otp).status_code==401
