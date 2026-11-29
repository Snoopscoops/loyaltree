-- Draft only; not applied to production.
BEGIN;
CREATE TABLE public.lt_weekly_recaps (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id integer NOT NULL REFERENCES public.businesses(id),
 branch_key text NOT NULL DEFAULT '',
 week_start date NOT NULL CHECK (extract(isodow from week_start)=1),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 report jsonb NOT NULL CHECK(jsonb_typeof(report)='object'),
 published_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(business_id,branch_key,week_start,version),
 UNIQUE(id,business_id)
);
CREATE TABLE public.lt_weekly_recap_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 recap_id uuid NOT NULL,
 business_id integer NOT NULL,
 recipient_subject text NOT NULL CHECK(length(btrim(recipient_subject)) BETWEEN 1 AND 255),
 channel text NOT NULL CHECK(channel IN ('push','email')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','leased','sent','failed','cancelled')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz,
 FOREIGN KEY(recap_id,business_id) REFERENCES public.lt_weekly_recaps(id,business_id),
 UNIQUE(recap_id,recipient_subject,channel)
);
CREATE INDEX lt_weekly_recaps_archive ON public.lt_weekly_recaps(business_id,branch_key,week_start DESC,version DESC);
CREATE INDEX lt_weekly_deliveries_due ON public.lt_weekly_recap_deliveries(status,next_attempt_at);
ALTER TABLE public.lt_weekly_recaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_weekly_recap_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lt_weekly_recaps,public.lt_weekly_recap_deliveries FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.lt_weekly_recaps TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.lt_weekly_recap_deliveries TO service_role;
COMMIT;
