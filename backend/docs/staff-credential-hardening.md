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
