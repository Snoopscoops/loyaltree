-- Draft migration. Apply only after auth integration and isolated tests.
BEGIN;
CREATE TABLE IF NOT EXISTS public.lt_support_agents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 auth_subject text NOT NULL UNIQUE CHECK (length(btrim(auth_subject)) BETWEEN 1 AND 255),
 display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 100),
 role text NOT NULL CHECK (role IN ('super_admin','support_lead','support_agent')),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.lt_support_tickets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id integer NOT NULL REFERENCES public.businesses(id),
 branch_public_id text,
 requester_subject text NOT NULL CHECK (length(btrim(requester_subject)) BETWEEN 1 AND 255),
 category text NOT NULL CHECK (category IN ('technical','loyalty','orders','billing','feature','other')),
 subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 200),
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','waiting_customer','resolved')),
 assigned_agent uuid REFERENCES public.lt_support_agents(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,business_id)
);
CREATE TABLE IF NOT EXISTS public.lt_support_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 ticket_id uuid NOT NULL,
 business_id integer NOT NULL,
 sender_kind text NOT NULL CHECK (sender_kind IN ('merchant','agent','bot')),
 sender_subject text NOT NULL CHECK (length(btrim(sender_subject)) BETWEEN 1 AND 255),
 agent_id uuid REFERENCES public.lt_support_agents(id),
 sender_name text NOT NULL CHECK (length(btrim(sender_name)) BETWEEN 1 AND 100),
 body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 6000),
 internal_note boolean NOT NULL DEFAULT false,
 client_request_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(ticket_id,business_id) REFERENCES public.lt_support_tickets(id,business_id),
 CHECK ((sender_kind='agent')=(agent_id IS NOT NULL)),
 CHECK (NOT internal_note OR sender_kind='agent'),
 UNIQUE(ticket_id,sender_kind,sender_subject,client_request_id),
 UNIQUE(ticket_id,business_id,id)
);
CREATE TABLE IF NOT EXISTS public.lt_support_reads (
 ticket_id uuid NOT NULL,
 business_id integer NOT NULL,
 reader_kind text NOT NULL CHECK(reader_kind IN ('merchant','agent')),
 reader_subject text NOT NULL CHECK(length(btrim(reader_subject)) BETWEEN 1 AND 255),
 last_message_id bigint NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(ticket_id,reader_kind,reader_subject),
 FOREIGN KEY(ticket_id,business_id,last_message_id) REFERENCES public.lt_support_messages(ticket_id,business_id,id)
);
CREATE TABLE IF NOT EXISTS public.lt_support_assignment_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 ticket_id uuid NOT NULL,
 business_id integer NOT NULL,
 performed_by uuid NOT NULL REFERENCES public.lt_support_agents(id),
 previous_agent uuid REFERENCES public.lt_support_agents(id),
 next_agent uuid REFERENCES public.lt_support_agents(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(ticket_id,business_id) REFERENCES public.lt_support_tickets(id,business_id)
);
CREATE INDEX IF NOT EXISTS lt_support_ticket_business ON public.lt_support_tickets(business_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS lt_support_ticket_queue ON public.lt_support_tickets(status,assigned_agent,updated_at DESC);
CREATE INDEX IF NOT EXISTS lt_support_message_history ON public.lt_support_messages(ticket_id,id);
CREATE INDEX IF NOT EXISTS lt_support_assignment_history ON public.lt_support_assignment_events(ticket_id,id);
ALTER TABLE public.lt_support_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_support_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_support_assignment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lt_support_agents,public.lt_support_tickets,public.lt_support_messages,public.lt_support_reads,public.lt_support_assignment_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.lt_support_agents,public.lt_support_tickets,public.lt_support_reads TO service_role;
GRANT SELECT,INSERT ON public.lt_support_messages,public.lt_support_assignment_events TO service_role;
REVOKE ALL ON SEQUENCE public.lt_support_messages_id_seq,public.lt_support_assignment_events_id_seq FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SEQUENCE public.lt_support_messages_id_seq,public.lt_support_assignment_events_id_seq TO service_role;
-- The trusted backend must authorize every operation, enforce monotonic read
-- cursors, derive identities from verified sessions, and filter internal notes.
-- No direct browser/mobile access and no authentication credentials stored here.
COMMIT;
