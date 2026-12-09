-- Draft, requires separate production approval. No customer or merchant configuration changes.
BEGIN;
CREATE TABLE public.lt_geofence_schedule_sync (
 business_id integer PRIMARY KEY REFERENCES public.businesses(id),
 revision text NOT NULL, customer_cursor bigint NOT NULL DEFAULT 0,
 google_done boolean NOT NULL DEFAULT false, complete boolean NOT NULL DEFAULT false,
 lease_id uuid, lease_until timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lt_geofence_schedule_sync ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lt_geofence_schedule_sync FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.lt_geofence_schedule_sync TO service_role;
CREATE FUNCTION public.lt_geofence_schedule_claim(p_business_id integer,p_revision text,p_lease uuid)
RETURNS TABLE(revision text,customer_cursor bigint,google_done boolean,complete boolean)
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 INSERT INTO public.lt_geofence_schedule_sync AS s(business_id,revision,lease_id,lease_until)
 VALUES(p_business_id,p_revision,p_lease,now()+interval '10 minutes')
 ON CONFLICT(business_id) DO UPDATE SET
 revision=excluded.revision,
 customer_cursor=CASE WHEN s.revision=excluded.revision THEN s.customer_cursor ELSE 0 END,
 google_done=CASE WHEN s.revision=excluded.revision THEN s.google_done ELSE false END,
 complete=false,lease_id=p_lease,lease_until=now()+interval '10 minutes',updated_at=now()
 WHERE (s.lease_until IS NULL OR s.lease_until<=now()) AND (s.revision<>excluded.revision OR NOT s.complete)
 RETURNING s.revision,s.customer_cursor,s.google_done,s.complete;
$$;
CREATE FUNCTION public.lt_geofence_schedule_finish(p_business_id integer,p_revision text,p_lease uuid,p_customer_cursor bigint,p_google_done boolean,p_complete boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
BEGIN
 UPDATE public.lt_geofence_schedule_sync SET customer_cursor=p_customer_cursor,google_done=p_google_done,
 complete=p_complete,lease_id=NULL,lease_until=NULL,updated_at=now()
 WHERE business_id=p_business_id AND revision=p_revision AND lease_id=p_lease AND lease_until>now();
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.lt_geofence_schedule_claim(integer,text,uuid),public.lt_geofence_schedule_finish(integer,text,uuid,bigint,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lt_geofence_schedule_claim(integer,text,uuid),public.lt_geofence_schedule_finish(integer,text,uuid,bigint,boolean,boolean) TO service_role;
COMMIT;
