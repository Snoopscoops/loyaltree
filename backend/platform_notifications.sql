-- Draft only; apply after review. No public client table grants.
BEGIN;
CREATE TABLE public.lt_notification_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id integer NOT NULL REFERENCES public.businesses(id),
 kind text NOT NULL CHECK(kind IN ('support_message','support_assignment','weekly_recap')),
 target_id uuid NOT NULL,
 dedupe_key text NOT NULL UNIQUE,
 materialized_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(length(dedupe_key) BETWEEN 1 AND 255)
);
CREATE TABLE public.lt_notification_inbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id uuid NOT NULL REFERENCES public.lt_notification_events(id),
 audience text NOT NULL CHECK(audience IN ('merchant','team')),
 recipient_subject text NOT NULL CHECK(length(btrim(recipient_subject)) BETWEEN 1 AND 255),
 read_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(event_id,audience,recipient_subject)
);
CREATE TABLE public.lt_notification_push (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 inbox_id uuid NOT NULL REFERENCES public.lt_notification_inbox(id),
 device_key text NOT NULL CHECK(length(device_key) BETWEEN 1 AND 255),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','sent','retry','cancelled','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 lease_id uuid,
 lease_until timestamptz,
 sent_at timestamptz,
 UNIQUE(inbox_id,device_key)
);
CREATE INDEX lt_notification_pending_events ON public.lt_notification_events(created_at,id) WHERE materialized_at IS NULL;
CREATE INDEX lt_notification_inbox_recipient ON public.lt_notification_inbox(audience,recipient_subject,created_at DESC);
CREATE INDEX lt_notification_push_due ON public.lt_notification_push(state,next_attempt_at);
ALTER TABLE public.lt_notification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_notification_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_notification_push ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lt_notification_events,public.lt_notification_inbox,public.lt_notification_push FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.lt_notification_events TO service_role;
GRANT UPDATE(materialized_at) ON public.lt_notification_events TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.lt_notification_inbox,public.lt_notification_push TO service_role;
COMMIT;
