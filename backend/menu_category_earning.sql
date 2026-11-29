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
