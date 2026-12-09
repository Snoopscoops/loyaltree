"""Synthetic certificates only: no Apple private material or network."""
import base64
import unittest
from datetime import datetime, timedelta, timezone
from cryptography import x509
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from backend.tools.apple_certificate_check import inspect

def fixture(expired=False):
    now=datetime.now(timezone.utc)
    ca=ec.generate_private_key(ec.SECP256R1())
    leaf=ec.generate_private_key(ec.SECP256R1())
    ca_name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'Synthetic intermediate')])
    leaf_name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'Synthetic pass'),x509.NameAttribute(NameOID.USER_ID,'pass.fixture'),x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME,'TEAMFIXTURE')])
    def issue(subject,issuer,key,signer,end):
        return x509.CertificateBuilder().subject_name(subject).issuer_name(issuer).public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(days=10)).not_valid_after(end).sign(signer,hashes.SHA256())
    intermediate=issue(ca_name,ca_name,ca,ca,now+timedelta(days=90))
    certificate=issue(leaf_name,ca_name,leaf,ca,now+timedelta(days=-1 if expired else 30))
    def enc(b):return base64.b64encode(b).decode()
    return dict(APPLE_PASS_CERTIFICATE=enc(certificate.public_bytes(serialization.Encoding.PEM)),
        APPLE_PASS_PRIVATE_KEY=enc(leaf.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())),
        APPLE_WWDR_CERTIFICATE=enc(intermediate.public_bytes(serialization.Encoding.PEM)),
        APPLE_PASS_TYPE_IDENTIFIER='pass.fixture',APPLE_TEAM_IDENTIFIER='TEAMFIXTURE')

class CertificateTests(unittest.TestCase):
    def test_valid_synthetic_certificate(self):
        result=inspect(fixture())
        self.assertEqual(result['status'],'PASS',result)
        self.assertTrue(result['issuer_signature_valid'])
    def test_expiry_and_topic_mismatch(self):
        self.assertFalse(inspect(fixture(expired=True))['leaf_valid'])
        env=fixture();env['APPLE_PASS_TYPE_IDENTIFIER']='pass.wrong'
        result=inspect(env)
        self.assertEqual(result['status'],'FAIL')
        self.assertFalse(result['topic_match'])
    def test_wrong_key_and_intermediate(self):
        env=fixture();other=fixture()
        env['APPLE_PASS_PRIVATE_KEY']=other['APPLE_PASS_PRIVATE_KEY']
        env['APPLE_WWDR_CERTIFICATE']=other['APPLE_WWDR_CERTIFICATE']
        result=inspect(env)
        self.assertEqual(result['status'],'FAIL')
        self.assertFalse(result['key_match'])
        self.assertFalse(result['issuer_signature_valid'])
    def test_missing_credentials_do_not_leak(self):
        self.assertEqual(inspect({})['status'],'FAIL')
if __name__=='__main__': unittest.main()
