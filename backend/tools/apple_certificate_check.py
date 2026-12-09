"""Read-only certificate diagnostics. Run in the backend environment; never print credentials."""
import base64
import json
import os
from datetime import datetime, timezone
from cryptography import x509
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

def inspect(env):
    def cert(raw):
        try:
            return x509.load_pem_x509_certificate(raw)
        except ValueError:
            return x509.load_der_x509_certificate(raw)
    def expiry(c):
        value = getattr(c, 'not_valid_after_utc', None)
        return value if value is not None else c.not_valid_after.replace(tzinfo=timezone.utc)
    def start(c):
        value = getattr(c, 'not_valid_before_utc', None)
        return value if value is not None else c.not_valid_before.replace(tzinfo=timezone.utc)
    try:
        password = (env.get('APPLE_PASS_CERTIFICATE_PASSWORD') or '').encode() or None
        raw = base64.b64decode(env['APPLE_PASS_CERTIFICATE'], validate=True)
        if env.get('APPLE_PASS_PRIVATE_KEY'):
            leaf = cert(raw)
            key = serialization.load_pem_private_key(base64.b64decode(env['APPLE_PASS_PRIVATE_KEY'], validate=True), password)
        else:
            key, leaf, _ = pkcs12.load_key_and_certificates(raw, password)
        wwdr = cert(base64.b64decode(env['APPLE_WWDR_CERTIFICATE'], validate=True))
        def pub(k):
            return k.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
        now = datetime.now(timezone.utc)
        topic = env.get('APPLE_PASS_TYPE_IDENTIFIER') or ''
        team = env.get('APPLE_TEAM_IDENTIFIER') or ''
        uids = [x.value for x in leaf.subject.get_attributes_for_oid(NameOID.USER_ID)]
        teams = [x.value for x in leaf.subject.get_attributes_for_oid(NameOID.ORGANIZATIONAL_UNIT_NAME)]
        try:
            leaf.verify_directly_issued_by(wwdr)
            issuer_signature_valid = True
        except Exception:
            issuer_signature_valid = False
        result = dict(issuer_signature_valid=issuer_signature_valid, key_match=pub(key.public_key())==pub(leaf.public_key()),
                      topic_match=bool(topic and topic in uids),
                      team_match=bool(team and team in teams),
                      issuer_name_match=leaf.issuer==wwdr.subject,
                      leaf_valid=start(leaf)<=now<expiry(leaf),
                      wwdr_valid=start(wwdr)<=now<expiry(wwdr),
                      leaf_expires=expiry(leaf).isoformat(),
                      wwdr_expires=expiry(wwdr).isoformat(),
                      leaf_days_remaining=(expiry(leaf)-now).days,
                      wwdr_days_remaining=(expiry(wwdr)-now).days)
        result['status']='PASS' if all(result[k] for k in ('key_match','topic_match','team_match','issuer_name_match','issuer_signature_valid','leaf_valid','wwdr_valid')) else 'FAIL'
        result['scope']='local certificate signature and metadata checks; not full Apple trust chain or device delivery'
        return result
    except Exception as exc:
        return {'status':'FAIL','error_type':type(exc).__name__}

if __name__=='__main__':
    report=inspect(os.environ)
    print(json.dumps(report))
    raise SystemExit(0 if report['status']=='PASS' else 1)
