-- Draft only; requires isolated PostgreSQL tests and verified auth integration.
BEGIN;
CREATE TABLE IF NOT EXISTS public.lt_platform_members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 auth_subject text NOT NULL UNIQUE CHECK (length(btrim(auth_subject)) BETWEEN 1 AND 255),
 display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 100),
 email text NOT NULL CHECK (length(btrim(email)) BETWEEN 3 AND 254),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS lt_platform_member_email_unique ON public.lt_platform_members(lower(btrim(email)));
CREATE TABLE IF NOT EXISTS public.lt_platform_member_roles (
 member_id uuid NOT NULL REFERENCES public.lt_platform_members(id),
 role text NOT NULL CHECK(role IN ('super_admin','operations_admin','finance_admin','technical_admin','support_lead','support_agent','sales_accounts','analyst')),
 PRIMARY KEY(member_id,role)
);
CREATE TABLE IF NOT EXISTS public.lt_platform_delegations (
 member_id uuid NOT NULL REFERENCES public.lt_platform_members(id),
 permission text NOT NULL CHECK(permission='team.invite_support_agent'),
 PRIMARY KEY(member_id,permission)
);
CREATE TABLE IF NOT EXISTS public.lt_platform_invites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL CHECK(length(btrim(email)) BETWEEN 3 AND 254),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 100),
 token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[0-9a-f]{64}$'),
 created_by uuid NOT NULL REFERENCES public.lt_platform_members(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 accepted_at timestamptz,
 revoked_at timestamptz,
 accepted_by uuid REFERENCES public.lt_platform_members(id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '7 days'),
 CHECK((accepted_at IS NULL)=(accepted_by IS NULL)),
 CHECK(accepted_at IS NULL OR (accepted_at>=created_at AND accepted_at<=expires_at)),
 CHECK(accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE TABLE IF NOT EXISTS public.lt_platform_invite_roles (
 invite_id uuid NOT NULL REFERENCES public.lt_platform_invites(id),
 role text NOT NULL CHECK(role IN ('super_admin','operations_admin','finance_admin','technical_admin','support_lead','support_agent','sales_accounts','analyst')),
 PRIMARY KEY(invite_id,role)
);
CREATE TABLE IF NOT EXISTS public.lt_platform_team_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL REFERENCES public.lt_platform_members(id),
 target_id uuid REFERENCES public.lt_platform_members(id),
 invite_id uuid REFERENCES public.lt_platform_invites(id),
 action text NOT NULL CHECK(action IN ('invite_created','invite_revoked','invite_accepted','roles_changed','account_suspended','account_reactivated','delegation_changed')),
 detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(detail)='object'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lt_platform_audit_time ON public.lt_platform_team_audit(created_at DESC);
ALTER TABLE public.lt_platform_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_platform_member_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_platform_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_platform_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_platform_invite_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_platform_team_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lt_platform_members,public.lt_platform_member_roles,public.lt_platform_delegations,public.lt_platform_invites,public.lt_platform_invite_roles,public.lt_platform_team_audit FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.lt_platform_members,public.lt_platform_member_roles,public.lt_platform_delegations,public.lt_platform_invites,public.lt_platform_invite_roles,public.lt_platform_team_audit TO service_role;
-- Intentionally no runtime write grants yet. A later reviewed transaction API
-- must serialize membership changes, enforce last-admin protection, validate
-- verified email, consume invitation once, recheck inviter authorization and
-- write audit events atomically. Never persist raw invitation tokens.
COMMIT;
