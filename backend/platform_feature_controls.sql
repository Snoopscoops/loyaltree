-- Draft only. No flags enabled by default; review before production migration.
BEGIN;
CREATE TABLE public.lt_platform_feature_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 feature text NOT NULL CHECK(feature IN ('support_chat','weekly_recaps','notification_center','team_management','help_center')),
 audience text NOT NULL CHECK(audience IN ('merchant','team')),
 business_id integer REFERENCES public.businesses(id),
 enabled boolean NOT NULL DEFAULT false,
 updated_by uuid NOT NULL REFERENCES public.lt_platform_members(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(business_id IS NULL OR audience='merchant'),
 CHECK(feature<>'team_management' OR audience='team')
);
CREATE UNIQUE INDEX lt_feature_global_unique ON public.lt_platform_feature_rules(feature,audience) WHERE business_id IS NULL;
CREATE UNIQUE INDEX lt_feature_business_unique ON public.lt_platform_feature_rules(feature,audience,business_id) WHERE business_id IS NOT NULL;
CREATE TABLE public.lt_platform_feature_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 rule_id uuid NOT NULL REFERENCES public.lt_platform_feature_rules(id),
 actor_id uuid NOT NULL REFERENCES public.lt_platform_members(id),
 previous_enabled boolean,
 new_enabled boolean NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lt_platform_feature_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_platform_feature_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lt_platform_feature_rules,public.lt_platform_feature_audit FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.lt_platform_feature_rules,public.lt_platform_feature_audit TO service_role;
-- Writes intentionally restricted until dedicated runtime transaction review.
COMMIT;
