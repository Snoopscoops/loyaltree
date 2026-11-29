BEGIN;
CREATE TABLE IF NOT EXISTS public.menu_staff_shifts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id bigint NOT NULL,
 staff_id bigint NOT NULL,
 staff_name text NOT NULL,
 role text NOT NULL CHECK (role IN ('manager','cashier')),
 branch_public_id text NOT NULL CHECK (length(branch_public_id)>0),
 clock_in timestamptz NOT NULL DEFAULT clock_timestamp(),
 clock_out timestamptz,
 CHECK (clock_out IS NULL OR clock_out >= clock_in)
);
CREATE UNIQUE INDEX IF NOT EXISTS menu_staff_one_active_shift
 ON public.menu_staff_shifts(business_id,staff_id) WHERE clock_out IS NULL;
CREATE INDEX IF NOT EXISTS menu_staff_shift_branch_time
 ON public.menu_staff_shifts(business_id,branch_public_id,clock_in DESC);
ALTER TABLE public.menu_staff_shifts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.menu_staff_shifts FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.menu_staff_shifts TO service_role;
CREATE OR REPLACE FUNCTION public.menu_staff_shift_clock(
 p_business_id bigint,p_staff_id bigint,p_name text,p_role text,p_branch text,
 p_action text,p_shift_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_shift public.menu_staff_shifts%ROWTYPE;
BEGIN
 IF p_business_id IS NULL OR p_staff_id IS NULL OR p_role IS NULL OR p_role NOT IN ('manager','cashier')
 OR p_action IS NULL OR p_action NOT IN ('in','out') THEN
   RAISE EXCEPTION 'Invalid shift request' USING ERRCODE='22023';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
   'menu_staff_shift:'||p_business_id::text||':'||p_staff_id::text,0));
 IF p_action='in' THEN
   IF p_branch IS NULL OR btrim(p_branch)='' THEN
     RAISE EXCEPTION 'A branch is required' USING ERRCODE='22023';
   END IF;
   SELECT * INTO v_shift FROM public.menu_staff_shifts
    WHERE business_id=p_business_id AND staff_id=p_staff_id AND clock_out IS NULL;
   IF FOUND THEN
     IF v_shift.branch_public_id<>p_branch THEN
       RAISE EXCEPTION 'An active shift exists at another branch' USING ERRCODE='23514';
     END IF;
     RETURN to_jsonb(v_shift);
   END IF;
   INSERT INTO public.menu_staff_shifts(business_id,staff_id,staff_name,role,branch_public_id)
    VALUES(p_business_id,p_staff_id,coalesce(p_name,''),p_role,p_branch)
    RETURNING * INTO v_shift;
 ELSE
   IF p_shift_id IS NULL THEN RAISE EXCEPTION 'Shift ID required' USING ERRCODE='22023'; END IF;
   SELECT * INTO v_shift FROM public.menu_staff_shifts
    WHERE id=p_shift_id AND business_id=p_business_id AND staff_id=p_staff_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Shift not found' USING ERRCODE='P0002'; END IF;
   IF v_shift.clock_out IS NULL THEN
     UPDATE public.menu_staff_shifts SET clock_out=clock_timestamp()
      WHERE id=v_shift.id RETURNING * INTO v_shift;
   END IF;
 END IF;
 RETURN to_jsonb(v_shift);
END $$;
REVOKE ALL ON FUNCTION public.menu_staff_shift_clock(bigint,bigint,text,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_staff_shift_clock(bigint,bigint,text,text,text,text,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.menu_staff_shift_report(
 p_business_id bigint,p_branch text,p_since timestamptz
) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH selected AS (
  SELECT * FROM public.menu_staff_shifts
  WHERE business_id=p_business_id AND (p_branch IS NULL OR branch_public_id=p_branch)
    AND (clock_out IS NULL OR clock_out>=p_since)
  ORDER BY (clock_out IS NULL) DESC,clock_in DESC,id LIMIT 201
 ), details AS (
  SELECT s.*,extract(epoch FROM (coalesce(s.clock_out,statement_timestamp())-s.clock_in))::bigint AS elapsed_seconds,
    a.actions,a.orders_handled,a.completed
  FROM (SELECT * FROM selected LIMIT 200) s
  CROSS JOIN LATERAL (
    SELECT count(*) AS actions,count(DISTINCT e.order_public_id) AS orders_handled,
      count(*) FILTER (WHERE e.operation='completed') AS completed
    FROM public.menu_counter_order_adjustments e
    JOIN public.menu_counter_orders o ON o.business_id=e.business_id AND o.public_id=e.order_public_id
    WHERE e.business_id=s.business_id AND o.branch_public_id=s.branch_public_id
      AND e.actor IN ('manager:'||s.staff_id::text,'cashier:'||s.staff_id::text)
      AND e.created_at>=s.clock_in AND e.created_at<coalesce(s.clock_out,statement_timestamp())
  ) a
 )
 SELECT jsonb_build_object('shifts',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY (d.clock_out IS NULL) DESC,d.clock_in DESC,d.id) FROM details d),'[]'::jsonb),
 'truncated',(SELECT count(*)>200 FROM selected));
$$;
REVOKE ALL ON FUNCTION public.menu_staff_shift_report(bigint,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_staff_shift_report(bigint,text,timestamptz) TO service_role;
CREATE TABLE IF NOT EXISTS public.menu_staff_shift_corrections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id bigint NOT NULL,
 shift_id uuid NOT NULL REFERENCES public.menu_staff_shifts(id),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
 before_clock_in timestamptz NOT NULL,
 before_clock_out timestamptz,
 after_clock_in timestamptz NOT NULL,
 after_clock_out timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor text NOT NULL CHECK(actor='owner'),
 CHECK(after_clock_out>=after_clock_in)
);
ALTER TABLE public.menu_staff_shift_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.menu_staff_shift_corrections FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.menu_staff_shift_corrections TO service_role;
CREATE OR REPLACE FUNCTION public.menu_staff_shift_correct(
 p_business_id bigint,p_shift_id uuid,p_expected_in timestamptz,p_expected_out timestamptz,
 p_new_in timestamptz,p_new_out timestamptz,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_shift public.menu_staff_shifts%ROWTYPE; v_audit uuid;
BEGIN
 IF p_new_in IS NULL OR p_new_out IS NULL OR p_new_out<p_new_in OR p_new_out>statement_timestamp()
 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'Invalid correction' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_shift FROM public.menu_staff_shifts WHERE business_id=p_business_id AND id=p_shift_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Shift not found' USING ERRCODE='P0002'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
 'menu_staff_shift:'||p_business_id::text||':'||v_shift.staff_id::text,0));
 SELECT * INTO STRICT v_shift FROM public.menu_staff_shifts WHERE business_id=p_business_id AND id=p_shift_id FOR UPDATE;
 IF v_shift.clock_in IS DISTINCT FROM p_expected_in OR v_shift.clock_out IS DISTINCT FROM p_expected_out THEN
  RAISE EXCEPTION 'Shift changed; refresh first' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.menu_staff_shifts s WHERE s.business_id=p_business_id
 AND s.staff_id=v_shift.staff_id AND s.id<>p_shift_id AND s.clock_in<p_new_out
 AND coalesce(s.clock_out,'infinity'::timestamptz)>p_new_in) THEN
  RAISE EXCEPTION 'Correction overlaps another shift' USING ERRCODE='23514';
 END IF;
 INSERT INTO public.menu_staff_shift_corrections(business_id,shift_id,reason,before_clock_in,before_clock_out,after_clock_in,after_clock_out,actor)
 VALUES(p_business_id,p_shift_id,btrim(p_reason),v_shift.clock_in,v_shift.clock_out,p_new_in,p_new_out,'owner')
 RETURNING id INTO v_audit;
 UPDATE public.menu_staff_shifts SET clock_in=p_new_in,clock_out=p_new_out WHERE id=p_shift_id RETURNING * INTO v_shift;
 RETURN jsonb_build_object('shift',to_jsonb(v_shift),'correction_id',v_audit);
END $$;
REVOKE ALL ON FUNCTION public.menu_staff_shift_correct(bigint,uuid,timestamptz,timestamptz,timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_staff_shift_correct(bigint,uuid,timestamptz,timestamptz,timestamptz,timestamptz,text) TO service_role;
-- Keep the recent timeline bounded separately from the analytical sample.
CREATE OR REPLACE FUNCTION public.menu_staff_activity_report_sample(
 p_business_id bigint,p_branch text,p_since timestamptz
) RETURNS TABLE(order_public_id text,order_number text,branch_public_id text,
 operation text,actor text,staff_name text,created_at timestamptz)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT a.order_public_id,o.order_number::text,o.branch_public_id::text,
 a.operation,a.actor,CASE WHEN a.actor='owner' THEN 'Owner' ELSE coalesce(s.name::text,a.actor) END,a.created_at
 FROM public.menu_counter_order_adjustments a
 JOIN public.menu_counter_orders o ON o.business_id=a.business_id AND o.public_id=a.order_public_id
 LEFT JOIN public.staff s ON s.business_id=a.business_id AND s.id::text=split_part(a.actor,':',2)
 WHERE a.business_id=p_business_id AND (p_branch IS NULL OR o.branch_public_id=p_branch)
 AND a.created_at>=p_since
 ORDER BY a.created_at DESC,a.request_id DESC LIMIT 5001;
$$;
REVOKE ALL ON FUNCTION public.menu_staff_activity_report_sample(bigint,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.menu_staff_activity_report_sample(bigint,text,timestamptz) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
