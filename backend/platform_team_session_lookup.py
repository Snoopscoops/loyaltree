"""Check the provider session on every authenticated team request.
Connection factory must use a restricted identity-database login, not production
merchant database credentials. Errors fail closed at the identity boundary.
"""
from uuid import UUID

def build_session_lookup(connect):
    def active(subject, session_id):
        try:
            user_id=str(UUID(subject))
            sid=str(UUID(session_id))
        except (ValueError,TypeError,AttributeError):
            return False
        conn=connect()
        try:
            with conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT lt_team_identity.session_is_active(%s::uuid,%s::uuid)",(user_id,sid))
                    row=cur.fetchone()
                    return bool(row and row[0] is True)
        finally:
            conn.close()
    return active
