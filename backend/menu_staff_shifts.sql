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
NOTIFY pgrst,'reload schema';
COMMIT;
