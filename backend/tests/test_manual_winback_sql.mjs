// Run with PGLITE_MODULE set to the resolved module, or install @electric-sql/pglite.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const { PGlite } = await import(process.env.PGLITE_MODULE ? pathToFileURL(process.env.PGLITE_MODULE) : '@electric-sql/pglite')
const db = new PGlite()
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE businesses(id bigint PRIMARY KEY,status text,plan text);
CREATE TABLE staff(id bigint PRIMARY KEY);
CREATE TABLE branches(id bigint PRIMARY KEY,name text);
CREATE TABLE customers(id bigint PRIMARY KEY,business_id bigint,program_id bigint,public_id text,email text);
CREATE TABLE loyalty_programs(id bigint PRIMARY KEY,business_id bigint,is_active boolean,card_type text);
CREATE TABLE stamp_events(customer_id bigint,business_id bigint,created_at timestamptz);
CREATE TABLE points_events(customer_id bigint,business_id bigint,created_at timestamptz);
CREATE TABLE menu_counter_orders(business_id bigint,member_customer_public_id text,status text,payment_status text,payment_method text,created_at timestamptz);
CREATE TABLE pos_transactions(business_id bigint,customer_id bigint,transaction_type text,status text,transacted_at timestamptz);
CREATE TABLE coupons(id bigserial PRIMARY KEY,public_id text UNIQUE,business_id bigint,customer_id bigint,reward_text text,status text,expires_at date,created_at timestamptz,redeemed_at timestamptz,redeemed_by_staff_id bigint);
CREATE TABLE wallet_sync_jobs(business_id bigint,customer_id bigint,reason text,status text,attempts int,next_attempt_at timestamptz);
`)
for (const file of ['enterprise_campaigns.sql','churn_discount_policy_v1.sql','churn_discount_issuance_v4.sql','churn_discount_manual_v5.sql']) {
  await db.exec(await readFile(new URL('../'+file, import.meta.url),'utf8'))
}
const value = async (s,p=[]) => (await db.query(s,p)).rows[0].v
await db.exec(`
INSERT INTO businesses VALUES(1,'ACTIVE','pro'),(2,'ACTIVE','pro'),(3,'ACTIVE','starter');
INSERT INTO loyalty_programs VALUES(1,1,true,'stamp'),(2,2,true,'points');
INSERT INTO customers VALUES
(11,1,1,'a','a@example.invalid'),(12,1,1,'b','b@example.invalid'),
(13,1,1,'c','c@example.invalid'),(14,1,1,'d','d@example.invalid'),
(15,1,1,'e','e@example.invalid'),(21,2,2,'other','other@example.invalid');
INSERT INTO churn_marketing_consent (business_id,customer_id,verified_email,allowed,notice_version) VALUES
(1,11,'a@example.invalid',true,'winback-v1'),(1,12,'b@example.invalid',false,'winback-v1'),
(1,13,'c@example.invalid',true,'winback-v1'),(1,14,'d@example.invalid',true,'winback-v1'),
(1,15,'outdated@example.invalid',true,'winback-v1'),(2,21,'other@example.invalid',true,'winback-v1');
INSERT INTO stamp_events VALUES
(11,1,now()-interval '50 days'),(12,1,now()-interval '45 days'),(13,1,now()-interval '55 days'),
(14,1,now()-interval '60 days'),(15,1,now()-interval '60 days');
INSERT INTO points_events VALUES(21,2,now()-interval '60 days');
INSERT INTO menu_counter_orders VALUES(1,'c','completed','paid','cash',now()-interval '2 days');
`)
const preview = async (id=1,p=10) => value('select churn_manual_coupon_batch($1,$2,7,30,\'percent_discount\',null) v',[id,p])
const approve = async (id,p,key) => value('select churn_manual_coupon_batch($1,$2,7,30,\'percent_discount\',null,$3) v',[id,p,key])
const count = async t => Number(await value('select count(*) v from '+t))
const first = await preview()
assert.equal(first.eligible,2)
assert.equal(await count('coupons'),0)
assert.equal(await count('winback_coupon_notifications'),0)
assert.equal((await preview(3)).status,'ineligible_business')
assert.equal((await approve(2,10,first.approval)).status,'stale')
assert.equal((await approve(1,20,first.approval)).status,'stale')
await db.exec('update churn_marketing_consent set allowed=false where customer_id=14')
assert.equal((await approve(1,10,first.approval)).status,'stale')
const narrowed=await preview()
assert.equal(narrowed.eligible,1)
await db.exec("alter table winback_coupon_notifications add constraint reject_job check (reward_label<>'10% off')")
await assert.rejects(approve(1,10,narrowed.approval))
assert.equal(await count('coupons'),0)
assert.equal(await count('churn_discount_claims'),0)
await db.exec('alter table winback_coupon_notifications drop constraint reject_job')
const issued = await approve(1,10,narrowed.approval)
assert.equal(issued.issued,1)
assert.equal(await count('coupons'),1)
assert.equal(await count('campaign_coupon_issues'),1)
assert.equal(await count('winback_coupon_notifications'),1)
assert.equal(await count('wallet_sync_jobs'),1)
assert.equal((await approve(1,10,narrowed.approval)).status,'stale')
assert.equal((await preview()).eligible,0)
const cid = await value('select public_id v from coupons')
const redeem = async (biz,total) => value('select churn_redeem_manual_coupon($1,11,$2,null,null,$3) v',[biz,cid,total])
assert.equal((await redeem(2,200)).status,'unavailable')
assert.equal((await redeem(1,null)).status,'invalid_total')
assert.deepEqual(await redeem(1,217.18),{status:'redeemed',discount:21.72,net:195.46})
assert.equal((await redeem(1,217.18)).status,'unavailable')
assert.equal(await value("select status v from campaign_coupon_issues"),'redeemed')
assert.equal(await value("select has_function_privilege('authenticated','churn_manual_coupon_batch(bigint,integer,integer,integer,text,text,text)','execute') v"),false)
// Reapply the migration without touching existing issued records.
await db.exec(await readFile(new URL('../churn_discount_manual_v5.sql', import.meta.url),'utf8'))
const free = async (item, approval=null) => value("select churn_manual_coupon_batch(2,null,7,30,'free_item',$1,$2) v",[item,approval])
const ip = await free('Iced latte')
assert.equal(ip.reward_label,'Free Iced latte')
assert.equal(ip.eligible,1)
assert.equal(await count('coupons'),1)
assert.equal((await free('Espresso',ip.approval)).status,'stale')
assert.equal((await free('Iced latte',ip.approval)).issued,1)
assert.equal((await preview(2)).eligible,0)
const freeId = await value('select public_id v from coupons where business_id=2')
assert.equal(await value('select reward_type v from coupons where business_id=2'),'free_item')
assert.equal(await value('select applicable_product_text v from campaign_coupon_issues where business_id=2'),'Iced latte')
assert.equal(await value('select reward_label v from winback_coupon_notifications where business_id=2'),'Free Iced latte')
const redeemFree = async (gross, confirmed) =>
  value('select churn_redeem_manual_coupon(2,21,$1,null,null,$2,$3) v',[freeId,gross,confirmed])
assert.equal((await redeemFree(null,false)).status,'confirm_free_item')
assert.equal((await redeemFree(100,true)).status,'unavailable')
assert.deepEqual(await redeemFree(null,true),{status:'redeemed',discount:null,net:null})
assert.equal((await redeemFree(null,true)).status,'unavailable')
assert.equal(await value("select metadata->>'free_item' v from campaign_activity where business_id=2 and activity_type='coupon_redeemed'"),'Iced latte')
await db.exec(await readFile(new URL('../churn_discount_manual_all_tiers_v6.sql', import.meta.url),'utf8'))
await db.exec(`
UPDATE businesses SET plan='growth' WHERE id=2;
INSERT INTO businesses VALUES(4,'SUSPENDED','starter');
INSERT INTO loyalty_programs VALUES(3,3,true,'points'),(4,4,true,'stamp');
INSERT INTO customers VALUES(31,3,3,'starter','starter@example.invalid'),(41,4,4,'suspended','suspended@example.invalid');
INSERT INTO churn_marketing_consent(business_id,customer_id,verified_email,allowed,notice_version) VALUES
  (3,31,'starter@example.invalid',true,'winback-v1'),(4,41,'suspended@example.invalid',true,'winback-v1');
INSERT INTO points_events VALUES(31,3,now()-interval '70 days'),(21,2,now()-interval '45 days');
INSERT INTO stamp_events VALUES(41,4,now()-interval '90 days');
`)
assert.equal((await preview(4)).status,'ineligible_business')
const starter = await preview(3)
assert.equal(starter.eligible,1)
assert.equal((await approve(3,10,starter.approval)).issued,1)
const growth = await free('Iced latte')
assert.equal(growth.eligible,1)
assert.equal((await free('Iced latte',growth.approval)).issued,1)
assert.equal((await preview(1)).status,'preview')
assert.equal(await count('winback_coupon_notifications'),4)
// An owner needs to see all inactive records, not just people in the coupon queue.
await db.exec(`
ALTER TABLE customers ADD COLUMN created_at timestamp;
UPDATE customers SET created_at=current_timestamp - interval '90 days';
CREATE TABLE membership_events(business_id bigint,customer_id bigint,created_at timestamptz,service_date date);
CREATE TABLE multipass_events(business_id bigint,customer_id bigint,created_at timestamptz,action text);
CREATE TABLE vip_events(business_id bigint,customer_id bigint,created_at timestamptz,action text);
CREATE TABLE employee_attendance_events(business_id bigint,customer_id bigint,created_at timestamptz,action text);
INSERT INTO loyalty_programs VALUES(5,1,true,'membership');
INSERT INTO customers VALUES
 (16,1,1,'old-no-activity','old@example.invalid',now()-interval '80 days'),
 (17,1,1,'new-no-activity','new@example.invalid',now()-interval '2 days'),
 (18,1,5,'membership-old','club@example.invalid',now()-interval '90 days'),
 (19,1,5,'membership-current','club2@example.invalid',now()-interval '90 days');
INSERT INTO membership_events VALUES(1,18,now()-interval '50 days',NULL),(1,19,now()-interval '1 day',NULL);
INSERT INTO menu_counter_orders VALUES(1,'d','completed','paid','visa',now()-interval '2 days');
-- Staff corrections and issue/clock-out events are not visits.
INSERT INTO vip_events VALUES(1,12,now(),'manual_adjustment');
INSERT INTO multipass_events VALUES(1,12,now(),'issued');
INSERT INTO employee_attendance_events VALUES(1,12,now(),'time_out');
-- A different business's event must not change this business's metrics.
INSERT INTO stamp_events VALUES(12,2,now());
`)
const visibilitySQL = await readFile(new URL('../churn_discount_inactivity_visibility_v7.sql', import.meta.url),'utf8')
await db.exec(visibilitySQL)
const result = await preview()
assert.deepEqual(result.inactivity,{
  inactive_total:5,previously_active:4,never_active:1,
  inactive_without_opt_in:4,eligible_before_daily_limit:0,
})
assert.equal(result.eligible,0)
assert.equal(await count('coupons'),4)
await db.exec(`UPDATE churn_marketing_consent SET allowed=true WHERE business_id=1 AND customer_id=12`)
const actionable = await preview()
assert.equal(actionable.eligible,1)
assert.equal(actionable.inactivity.inactive_total,5)
assert.equal(actionable.inactivity.inactive_without_opt_in,3)
await db.exec(`INSERT INTO menu_counter_orders VALUES(1,'b','completed','paid','visa',now()-interval '1 day')`)
assert.equal((await approve(1,10,actionable.approval)).status,'stale')
assert.equal((await preview()).inactivity.inactive_total,4)
assert.equal((await preview()).eligible,0)
assert.equal(await count('coupons'),4)
assert.equal(await value("select has_function_privilege('authenticated','winback_recorded_activity(bigint,bigint,date)','execute') v"),false)
// V8: a coupon can be saved without consent, but no pass update or notify job is sent.
const v8 = await readFile(new URL('../churn_discount_coupon_notice_split_v8.sql', import.meta.url),'utf8')
await db.exec(v8)
await db.exec(`
INSERT INTO customers VALUES
  (51,1,1,'no-consent','silent@example.invalid',now()-interval '90 days'),
  (52,1,1,'will-revoke','revoke@example.invalid',now()-interval '90 days'),
  (53,1,1,'has-consent','yes@example.invalid',now()-interval '90 days');
INSERT INTO stamp_events VALUES (51,1,now()-interval '50 days'),(52,1,now()-interval '51 days'),(53,1,now()-interval '52 days');
INSERT INTO churn_marketing_consent(business_id,customer_id,verified_email,allowed,notice_version) VALUES
  (1,52,'revoke@example.invalid',true,'winback-v1'),(1,53,'yes@example.invalid',true,'winback-v1');
`)
const beforeWallet = await count('wallet_sync_jobs')
const splitPreview = await preview()
assert.equal(splitPreview.eligible,4) // three new + prior stale-email customer
assert.equal(splitPreview.inactivity.notifications_opted_in,2)
assert.equal(await count('coupons'),4)
await db.exec("UPDATE churn_marketing_consent SET allowed=false WHERE business_id=1 AND customer_id=52")
const splitIssue = await approve(1,10,splitPreview.approval)
assert.equal(splitIssue.issued,4) // revocation did not invalidate coupon approval
assert.equal(await count('coupons'),8)
const notifications = (await db.query('select customer_id,status from winback_coupon_notifications where batch_key=$1 order by customer_id',[splitIssue.batch_id])).rows
assert.deepEqual(notifications,[{customer_id:15,status:'skipped'},{customer_id:51,status:'skipped'},
  {customer_id:52,status:'skipped'},{customer_id:53,status:'queued'}])
assert.equal(await count('wallet_sync_jobs'),beforeWallet+1)
assert.equal((await approve(1,10,splitPreview.approval)).status,'stale')
const lateCoupon = await value('select public_id v from coupons where customer_id=51')
assert.deepEqual(await value("select churn_redeem_manual_coupon(1,51,$1,null,null,220) v",[lateCoupon]),
  {status:'redeemed',discount:22,net:198})
await db.close()
console.log('PASS: preview-only, business/consent scope, recent activity, stale offers, atomic rollback, duplicate prevention, outbox, signed-role access and single-use percentage and free-item redemption, plus offer-type/label binding and account-only coupons without promotional permissions.')
