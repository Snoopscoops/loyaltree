from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend.platform_team_routes import VerifiedSession, build_team_router
from backend.platform_team_permissions import Principal

class Repo:
    def __init__(self):
        self.actor = Principal("admin", frozenset({"super_admin"}), True)
        self.calls = []
    def principal(self, subject):
        return self.actor
    def list_members(self,subject):
        return [{"id":"fixture","display_name":"Agent"}]
    def create_invitation(self, subject, draft):
        self.calls.append(("create",subject,draft))
        return "invite-fixture"
    def revoke_failed_delivery(self, subject, invite_id):
        self.calls.append(("failed",subject,invite_id))
    def accept_invitation(self,digest,subject,email):
        self.calls.append(("accept",digest,subject,email))
        return "member-fixture"
    def change_member(self,subject,member,roles,active):
        self.calls.append(("change",subject,member,roles,active))
    def revoke_invitation(self,subject,invite):
        self.calls.append(("revoke",subject,invite))

def setup(role="super_admin",active=True,verified=True,fresh=True,delivery_failure=False):
    repo=Repo()
    repo.actor=Principal("admin",frozenset({role}),active)
    delivered=[]
    def identity():
        return VerifiedSession("admin","admin@example.invalid",verified,fresh)
    def send(email,raw,expiry):
        if delivery_failure:
            raise RuntimeError("fixture transport error")
        delivered.append((email,raw))
    app=FastAPI()
    app.include_router(build_team_router(verified_session=identity,repository=repo,send_invitation=send))
    return TestClient(app),repo,delivered

BASE="/api/v1/platform/team"
BODY={"email":"agent@example.invalid","display_name":"Agent","roles":["support_agent"]}

def test_invite_and_token_not_returned():
    client,repo,delivered=setup()
    response=client.post(BASE+"/invitations",json=BODY)
    assert response.status_code==201
    assert len(delivered)==1
    assert delivered[0][1] not in response.text
    assert repo.calls[0][2].token_digest != delivered[0][1]

def test_denied_sessions_and_roles():
    for args,status in [({"verified":False},401),({"active":False},403),({"role":"support_agent"},403),({"fresh":False},403)]:
        client,repo,delivered=setup(**args)
        assert client.post(BASE+"/invitations",json=BODY).status_code==status
        assert not repo.calls and not delivered

def test_identity_injection_rejected():
    client,repo,_=setup()
    assert client.post(BASE+"/invitations",json=dict(BODY,actor="someone")).status_code==422
    assert not repo.calls

def test_failed_delivery():
    client,repo,_=setup(delivery_failure=True)
    assert client.post(BASE+"/invitations",json=BODY).status_code==503
    assert repo.calls[-1]==("failed","admin","invite-fixture")

def test_members_and_changes():
    client,repo,_=setup()
    assert client.get(BASE+"/members").status_code==200
    assert client.patch(BASE+"/members/fixture",json={"roles":["analyst"],"active":False}).status_code==200
    assert repo.calls[-1]==("change","admin","fixture",frozenset({"analyst"}),False)
    assert client.post(BASE+"/invitations/fixture/revoke").status_code==200
    assert repo.calls[-1]==("revoke","admin","fixture")
    client,repo,_=setup(role="support_lead")
    assert client.get(BASE+"/members").status_code==403
    assert client.patch(BASE+"/members/fixture",json={"roles":["super_admin"],"active":True}).status_code==403
    assert not repo.calls

def test_accept_uses_verified_identity():
    client,repo,_=setup()
    assert client.post(BASE+"/invitations/accept",json={"token":"A"*43}).status_code==200
    assert repo.calls[-1][2:]==("admin","admin@example.invalid")
    assert client.post(BASE+"/invitations/accept",json={"token":"A"*43,"email":"other@example.invalid"}).status_code==422
