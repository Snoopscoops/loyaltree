-- Draft, requires separate production approval. No customer or merchant configuration changes.
BEGIN;
CREATE TABLE public.lt_geofence_schedule_sync (
 business_id integer PRIMARY KEY REFERENCES public.businesses(id),
 revision text NOT NULL, customer_cursor bigint NOT NULL DEFAULT 0,
 google_done boolean NOT NULL DEFAULT false, complete boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lt_geofence_schedule_sync ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lt_geofence_schedule_sync FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.lt_geofence_schedule_sync TO service_role;
COMMIT;
