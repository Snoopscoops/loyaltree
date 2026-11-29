-- Draft: append-only staff activity, independent of the existing adjustment ledger.
CREATE TABLE IF NOT EXISTS public.menu_order_staff_activity (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id bigint NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    order_public_id text NOT NULL,
    branch_public_id text,
    action text NOT NULL CHECK (action IN ('accepted','preparing','ready','completed','cancelled','paid','void','add')),
    actor_role text NOT NULL CHECK (actor_role IN ('owner','manager','cashier','system','customer')),
    staff_id integer,
    actor_name text NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    previous_status text,
    resulting_status text,
    CHECK ((actor_role IN ('manager','cashier') AND staff_id IS NOT NULL) OR
           (actor_role NOT IN ('manager','cashier') AND staff_id IS NULL))
);
CREATE INDEX IF NOT EXISTS menu_order_staff_activity_order_idx
    ON public.menu_order_staff_activity (business_id,order_public_id,occurred_at,id);
CREATE INDEX IF NOT EXISTS menu_order_staff_activity_branch_idx
    ON public.menu_order_staff_activity (business_id,branch_public_id,occurred_at,id);
ALTER TABLE public.menu_order_staff_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.menu_order_staff_activity FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.menu_order_staff_activity TO service_role;
-- Integration must insert inside the same transaction as the order mutation.
-- No historical acceptance/completion identity is fabricated.
