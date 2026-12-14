# Staff credential hardening — stage 1

This draft contains isolated primitives and tests only. No live route, schema, credential, permission, or environment change is included. Do not deploy as a completed security fix.

Release gates:
- Inventory and update every credential creation, edit, authentication, transaction and response path. Review native and web clients, signed session validation, rate limits and reset/revocation.
- Prefer verified staff sessions over PIN-only authorization; ambiguous legacy credentials must never silently identify an arbitrary employee.
- Configure a separate high-entropy server-only pepper using the hosting secret manager. Do not log or persist it in the repository or database. Plan recovery/rotation before migration.
- Stage new hashes with atomic compare-and-swap and preserve current account identities. Confirm compatibility, then remove legacy readable credential fields and fallbacks only after all callers are migrated. Validate no secrets appear in API responses or logs.
- Use isolated synthetic fixtures to test login, role/tenant/branch isolation, session revocation, PIN reset, repeated attempts and transaction integrity.
- Review each privileged RPC's callers and authorization separately before drafting grants. Never test mutations against real customer balances.
- Explicit production migration and deployment approval required. A passing helper test is not release certification.

## Staged route wiring

The main web login, cashier verification, manager void credential, staff credential creation/update and twelve legacy transaction checks now use the staged adapters. Staff list/update responses omit credential fields. This is NOT a production migration: no secret or legacy removal has been applied. Check native/browser compatibility, all other credential callers, session freshness and durable attempt limits, and resolve ambiguous legacy client flows before release. Existing plaintext lookup is temporary; final migration must replace it or require a signed session. Do not mark P0 complete while the compatibility field remains.

## Staff session version draft

A staff token carries a staff-specific version. The canonical guard re-reads the current staff role, business, branch and version; manager and current-user guards also check the version. Async transaction call sites offload the guard to a worker thread. The draft migration adds a version counter and an atomic trigger; changing PIN, hash, email, permissions, role, branch, business or active state invalidates previously issued staff sessions. Existing unchanged staff sessions at version zero remain valid. Hash backfill will also revoke affected sessions, so schedule a coordinated sign-in window before applying it. Run disposable PostgreSQL tests and client regressions first. No migration has been applied to production.

## Persistent credential attempt limits (draft)

The staged adapter now reserves attempts atomically before email/PIN authentication (shared between web and scanner), PIN-only legacy transactions, and manager void verification. No raw identity or PIN is stored in the limiter. Limits count all attempts, including successful ones: email 12/5 min, manager void 8/5 min, legacy PIN-only 30/min per business. These are proposed defaults requiring workload and legacy-client verification. Existing process/device guards remain. The flag LT_STAFF_DURABLE_LIMITS=1 must be set with the separate secret and draft schema before final release; database failure then blocks authentication, not the entire website. A bounded service-only cleanup function is prepared; maintenance scheduling and volume/abuse tests are outstanding. Do not leave the flag disabled in a certified P0 rollout.

## PIN migration and indexed compatibility path (draft)

The additive draft schema adds a tenant-scoped keyed PIN lookup. The migration CLI defaults to aggregate-only read-only reporting. Apply requires separate approval and a server-local PostgreSQL connection; it verifies each salted hash before storing it, holds row-level locks during updates, preserves identities and all legacy values, and reports only counts. Existing mismatched versioned hashes stop that row rather than overwrite it. It is safe to rerun before cutover. The existing uppercase CASHIER role is recognized without rewriting the role. The hash-only flag is drafted, not activated. It rejects legacy plaintext and uses the indexed keyed lookup for unique legacy PIN-only requests; shared PIN-only requests still require signed login. All new credential writes must use the configured key and correct business scope. Before switching flags, verify complete coverage, coordinate session re-login, confirm all old client compatibility, secure backup/recovery, limiter operation and secret custody. A separately approved final cleanup is still required to remove readable PINs and prevent reintroduction. No live migration or credential retrieval has occurred.

## Final plaintext cleanup and privileged RPC grants (draft)

The offline cutover command is separately approval-gated. It locks staff writes, verifies every remaining readable PIN against its salted hash and tenant-keyed lookup, clears the live PIN column in a single transaction, and adds a constraint preventing reintroduction. It is irreversible for the live column; historical backups/logs need retention review, secure recovery and possible credential rotation. Apply only after approved hash-only backend deployment, complete coverage, client tests and maintenance coordination. Never use the legacy backend after cleanup.

The exact-signature ACL draft covers all 19 catalog findings and fails atomically if signatures drift. Seventeen functions have explicit backend call sites in main.py, the inventory function has two trigger attachments, and the wallet-sync claim caller requires separate verification. Do not apply grants until that worker, native clients, SQL-to-SQL dependencies, route authorization, payment authenticity and service-role execution paths have been reviewed. Synthetic PostgreSQL ACL tests do not establish production business-logic correctness. Supabase staff table already has RLS enabled, no policies, and no public-role SELECT/UPDATE grant. No production DDL or secrets have been touched.
