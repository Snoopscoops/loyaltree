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
