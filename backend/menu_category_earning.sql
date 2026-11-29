-- Draft migration: apply only after approval and full integration testing.
-- Separate settings row avoids modifying existing card/program records.
create table if not exists public.menu_category_earning_rules (
    business_id bigint primary key references public.businesses(id) on delete cascade,
    stamps jsonb not null default '{"mode":"all","category_ids":[]}'::jsonb,
    points jsonb not null default '{"mode":"all","category_ids":[]}'::jsonb,
    updated_at timestamptz not null default now(),
    constraint menu_category_stamps_shape check (
        jsonb_typeof(stamps) = 'object' and
        coalesce(stamps->>'mode','') in ('all','selected') and
        coalesce(jsonb_typeof(stamps->'category_ids'),'') = 'array'
    ),
    constraint menu_category_points_shape check (
        jsonb_typeof(points) = 'object' and
        coalesce(points->>'mode','') in ('all','selected') and
        coalesce(jsonb_typeof(points->'category_ids'),'') = 'array'
    )
);
alter table public.menu_category_earning_rules enable row level security;
revoke all on public.menu_category_earning_rules from public, anon, authenticated;
grant select, insert, update on public.menu_category_earning_rules to service_role;

-- Capture once, in the same transaction as the completion, for every
-- completion path including reward redemption. Do not backfill old orders.
ALTER TABLE public.menu_counter_orders
    ADD COLUMN IF NOT EXISTS earning_rules_snapshot jsonb;

CREATE OR REPLACE FUNCTION public.menu_capture_earning_rules()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $function$
BEGIN
    -- The snapshot is server-owned and immutable after completion.
    NEW.earning_rules_snapshot := OLD.earning_rules_snapshot;
    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
       AND OLD.earning_rules_snapshot IS NULL THEN
        SELECT jsonb_build_object('stamps',r.stamps,'points',r.points)
          INTO NEW.earning_rules_snapshot
          FROM public.menu_category_earning_rules r
          WHERE r.business_id = NEW.business_id;
        NEW.earning_rules_snapshot := coalesce(NEW.earning_rules_snapshot,
          '{"stamps":{"mode":"all","category_ids":[]},"points":{"mode":"all","category_ids":[]}}'::jsonb);
    END IF;
    RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.menu_capture_earning_rules() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.menu_capture_earning_rules() TO service_role;
DROP TRIGGER IF EXISTS menu_capture_earning_rules ON public.menu_counter_orders;
CREATE TRIGGER menu_capture_earning_rules BEFORE UPDATE OF status, earning_rules_snapshot
    ON public.menu_counter_orders FOR EACH ROW EXECUTE FUNCTION public.menu_capture_earning_rules();
