-- Draft migration. Apply only after approval and schema compatibility review.
BEGIN;
CREATE TABLE public.lt_staff_notices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id bigint NOT NULL REFERENCES public.businesses(id),
 actor_role text NOT NULL CHECK(actor_role IN ('owner','manager')),
 actor_staff_id bigint,
 branch_id bigint,
 request_key uuid NOT NULL,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 120),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((actor_role='owner' AND actor_staff_id IS NULL) OR
       (actor_role='manager' AND actor_staff_id IS NOT NULL AND branch_id IS NOT NULL))
);
CREATE UNIQUE INDEX lt_staff_notice_idempotency ON public.lt_staff_notices
 (business_id,actor_role,COALESCE(actor_staff_id,0),request_key);
CREATE TABLE public.lt_staff_notice_recipients (
 notice_id uuid NOT NULL REFERENCES public.lt_staff_notices(id),
 staff_id bigint NOT NULL,
 branch_id bigint,
 read_at timestamptz,
 PRIMARY KEY(notice_id,staff_id)
);
CREATE INDEX lt_staff_notice_recipient_idx ON public.lt_staff_notice_recipients(staff_id,notice_id);
ALTER TABLE public.lt_staff_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lt_staff_notice_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lt_staff_notices,public.lt_staff_notice_recipients FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.lt_staff_notices,public.lt_staff_notice_recipients TO service_role;
GRANT UPDATE(read_at) ON public.lt_staff_notice_recipients TO service_role;

CREATE FUNCTION public.lt_staff_notice_create(p_business_id bigint,p_actor_role text,p_actor_staff_id bigint,
 p_branch_public_id text,p_request_key uuid,p_title text,p_body text)
RETURNS TABLE(notice_id uuid,recipient_count bigint,duplicate boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE target_branch bigint; actor_branch bigint; notice uuid; old public.lt_staff_notices%ROWTYPE;
BEGIN
 IF p_actor_role NOT IN ('owner','manager') OR p_actor_role IS NULL THEN RAISE EXCEPTION 'sender denied' USING ERRCODE='42501'; END IF;
 IF p_actor_role='owner' AND p_actor_staff_id IS NOT NULL THEN RAISE EXCEPTION 'invalid actor' USING ERRCODE='42501'; END IF;
 IF NULLIF(p_branch_public_id,'') IS NOT NULL THEN
   SELECT b.id INTO target_branch FROM public.branches b WHERE b.business_id=p_business_id AND b.public_id::text=p_branch_public_id AND b.is_active IS TRUE;
   IF target_branch IS NULL THEN RAISE EXCEPTION 'branch denied' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_actor_role='manager' THEN
   SELECT s.branch_id INTO actor_branch FROM public.staff s WHERE s.id=p_actor_staff_id AND s.business_id=p_business_id AND s.role='manager' AND s.is_active IS TRUE FOR SHARE;
   IF actor_branch IS NULL OR target_branch IS DISTINCT FROM actor_branch THEN RAISE EXCEPTION 'manager scope denied' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO public.lt_staff_notices(business_id,actor_role,actor_staff_id,branch_id,request_key,title,body)
 VALUES(p_business_id,p_actor_role,p_actor_staff_id,target_branch,p_request_key,btrim(p_title),btrim(p_body))
 ON CONFLICT DO NOTHING RETURNING id INTO notice;
 IF notice IS NULL THEN
   SELECT * INTO old FROM public.lt_staff_notices n WHERE n.business_id=p_business_id AND n.actor_role=p_actor_role AND n.actor_staff_id IS NOT DISTINCT FROM p_actor_staff_id AND n.request_key=p_request_key;
   IF old.id IS NULL OR old.branch_id IS DISTINCT FROM target_branch OR old.title IS DISTINCT FROM btrim(p_title) OR old.body IS DISTINCT FROM btrim(p_body) THEN
     RAISE EXCEPTION 'request key conflict' USING ERRCODE='23505';
   END IF;
   RETURN QUERY SELECT old.id,count(*),true FROM public.lt_staff_notice_recipients r WHERE r.notice_id=old.id;
   RETURN;
 END IF;
 INSERT INTO public.lt_staff_notice_recipients(notice_id,staff_id,branch_id)
 SELECT notice,s.id,s.branch_id FROM public.staff s
 WHERE s.business_id=p_business_id AND s.is_active IS TRUE AND s.role IN ('manager','cashier')
 AND (target_branch IS NULL OR s.branch_id=target_branch)
 AND (s.branch_id IS NULL OR EXISTS(SELECT 1 FROM public.branches b WHERE b.id=s.branch_id AND b.business_id=p_business_id AND b.is_active IS TRUE))
 AND s.id IS DISTINCT FROM p_actor_staff_id;
 RETURN QUERY SELECT notice,count(*),false FROM public.lt_staff_notice_recipients r WHERE r.notice_id=notice;
END $$;
REVOKE ALL ON FUNCTION public.lt_staff_notice_create(bigint,text,bigint,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lt_staff_notice_create(bigint,text,bigint,text,uuid,text,text) TO service_role;

CREATE FUNCTION public.lt_staff_notice_inbox(p_business_id bigint,p_staff_id bigint,p_limit integer)
RETURNS TABLE(id uuid,title text,body text,actor_role text,created_at timestamptz,read boolean)
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT n.id,n.title,n.body,n.actor_role,n.created_at,r.read_at IS NOT NULL
 FROM public.lt_staff_notice_recipients r JOIN public.lt_staff_notices n ON n.id=r.notice_id
 JOIN public.staff s ON s.id=r.staff_id AND s.business_id=n.business_id
 WHERE n.business_id=p_business_id AND s.id=p_staff_id AND s.is_active IS TRUE
 AND s.role IN ('manager','cashier') AND s.branch_id IS NOT DISTINCT FROM r.branch_id
 AND (s.branch_id IS NULL OR EXISTS(SELECT 1 FROM public.branches b WHERE b.id=s.branch_id AND b.business_id=p_business_id AND b.is_active IS TRUE))
 AND (n.branch_id IS NULL OR n.branch_id=s.branch_id)
 ORDER BY n.created_at DESC,n.id LIMIT greatest(1,least(p_limit,100));
$$;
REVOKE ALL ON FUNCTION public.lt_staff_notice_inbox(bigint,bigint,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lt_staff_notice_inbox(bigint,bigint,integer) TO service_role;

CREATE FUNCTION public.lt_staff_notice_read(p_business_id bigint,p_staff_id bigint,p_notice_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
BEGIN
 UPDATE public.lt_staff_notice_recipients r SET read_at=COALESCE(r.read_at,now())
 FROM public.lt_staff_notices n,public.staff s
 WHERE n.id=r.notice_id AND n.id=p_notice_id AND n.business_id=p_business_id
 AND s.id=r.staff_id AND s.id=p_staff_id AND s.business_id=p_business_id
 AND s.is_active IS TRUE AND s.role IN ('manager','cashier') AND s.branch_id IS NOT DISTINCT FROM r.branch_id
 AND (s.branch_id IS NULL OR EXISTS(SELECT 1 FROM public.branches b WHERE b.id=s.branch_id AND b.business_id=p_business_id AND b.is_active IS TRUE))
 AND (n.branch_id IS NULL OR n.branch_id=s.branch_id);
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.lt_staff_notice_read(bigint,bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lt_staff_notice_read(bigint,bigint,uuid) TO service_role;
COMMIT;
