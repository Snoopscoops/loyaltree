-- DRAFT: apply only after approval. No credential or ledger changes.
BEGIN;
CREATE TABLE IF NOT EXISTS public.lt_staff_auth_attempt_windows (
    scope text NOT NULL CHECK (scope IN ('staff_email','legacy_pin','manager_void')),
    key_digest text NOT NULL CHECK (key_digest ~ '^[0-9a-f]{64}$'),
    attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 30),
    expires_at timestamptz NOT NULL,
    PRIMARY KEY(scope,key_digest)
);
ALTER TABLE public.lt_staff_auth_attempt_windows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lt_staff_auth_attempt_windows FROM PUBLIC, anon, authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.lt_staff_auth_attempt_windows TO service_role;
CREATE INDEX IF NOT EXISTS lt_staff_auth_attempt_expiry_idx ON public.lt_staff_auth_attempt_windows(expires_at);

CREATE OR REPLACE FUNCTION public.lt_reserve_staff_auth_attempt_v1(p_scope text,p_key text)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_expiry timestamptz;
  v_limit integer;
  v_window interval;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid attempt key' USING ERRCODE='22023';
  END IF;
  CASE p_scope
    WHEN 'staff_email' THEN v_limit:=12; v_window:=interval '5 minutes';
    WHEN 'manager_void' THEN v_limit:=8; v_window:=interval '5 minutes';
    WHEN 'legacy_pin' THEN v_limit:=30; v_window:=interval '1 minute';
    ELSE RAISE EXCEPTION 'Invalid attempt scope' USING ERRCODE='22023';
  END CASE;
  INSERT INTO public.lt_staff_auth_attempt_windows AS w(scope,key_digest,attempts,expires_at)
  VALUES(p_scope,p_key,1,v_now+v_window)
  ON CONFLICT(scope,key_digest) DO UPDATE
  SET attempts=CASE WHEN w.expires_at<=v_now THEN 1 ELSE w.attempts+1 END,
      expires_at=CASE WHEN w.expires_at<=v_now THEN v_now+v_window ELSE w.expires_at END
  WHERE w.expires_at<=v_now OR w.attempts<v_limit
  RETURNING expires_at INTO v_expiry;
  IF FOUND THEN RETURN 0; END IF;
  SELECT expires_at INTO v_expiry FROM public.lt_staff_auth_attempt_windows
    WHERE scope=p_scope AND key_digest=p_key;
  RETURN GREATEST(1,LEAST(900,COALESCE(ceil(extract(epoch FROM v_expiry-v_now))::integer,1)));
END;
$$;
REVOKE ALL ON FUNCTION public.lt_reserve_staff_auth_attempt_v1(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lt_reserve_staff_auth_attempt_v1(text,text) TO service_role;

-- Invoke only from an authorized maintenance worker; bounded cleanup.
CREATE OR REPLACE FUNCTION public.lt_cleanup_staff_auth_attempts_v1()
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog
AS $$
  WITH expired AS (
    SELECT scope,key_digest FROM public.lt_staff_auth_attempt_windows
    WHERE expires_at < clock_timestamp()-interval '1 day'
    ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
  ), deleted AS (
    DELETE FROM public.lt_staff_auth_attempt_windows w USING expired e
    WHERE w.scope=e.scope AND w.key_digest=e.key_digest RETURNING 1
  ) SELECT count(*)::integer FROM deleted;
$$;
REVOKE ALL ON FUNCTION public.lt_cleanup_staff_auth_attempts_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lt_cleanup_staff_auth_attempts_v1() TO service_role;
COMMIT;
