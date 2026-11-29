"""Offline first-admin setup. Never mount as a public or application route.
Operator supplies a verified dedicated identity session and an independently
approved exact subject/email, with a temporary privileged migration connection.
"""
from .platform_team_routes import VerifiedSession
from .platform_team_invites import normalized_email

def initialize_first_super_admin(connect,session,*,approved_subject,approved_email,display_name):
    if not isinstance(session,VerifiedSession) or not session.email_verified or not session.fresh_auth:
        raise PermissionError("Fresh verified identity required")
    if not approved_subject or session.subject!=approved_subject or normalized_email(session.email)!=normalized_email(approved_email):
        raise PermissionError("Identity does not match approved bootstrap")
    if not isinstance(display_name,str) or not 1<=len(display_name.strip())<=100:
        raise ValueError("Invalid name")
    conn=connect()
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("SELECT pg_catalog.pg_advisory_xact_lock(719841,1)")
                cur.execute("SELECT EXISTS(SELECT 1 FROM public.lt_platform_members)")
                if cur.fetchone()[0]:
                    raise PermissionError("Team already initialized")
                cur.execute("INSERT INTO public.lt_platform_members(auth_subject,display_name,email) VALUES(%s,%s,%s) RETURNING id",(session.subject,display_name.strip(),normalized_email(session.email)))
                member=cur.fetchone()[0]
                cur.execute("INSERT INTO public.lt_platform_member_roles(member_id,role) VALUES(%s,'super_admin')",(member,))
                cur.execute("INSERT INTO public.lt_platform_team_audit(actor_id,target_id,action,detail) VALUES(%s,%s,'roles_changed',jsonb_build_object('bootstrap',true,'after',jsonb_build_array('super_admin')))",(member,member))
                return str(member)
    finally:
        conn.close()
