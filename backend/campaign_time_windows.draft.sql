-- Review-only draft. Do not apply until the campaign release is approved.
-- Nullable fields preserve date-only behavior for existing campaigns.
begin;
alter table public.campaigns
  add column if not exists qualification_window jsonb,
  add column if not exists redemption_window jsonb;
alter table public.campaign_coupon_issues
  add column if not exists redemption_window jsonb;
-- No data rewrite, no grants and no changes to existing payment functions.
commit;
