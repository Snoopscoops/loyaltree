# Support Center and Weekly Recaps — acceptance criteria

Development only. Do not deploy or apply production schema until verified.

## Support
- Separate internal support identities; admin provisions and revokes accounts. No shared credentials or merchant role escalation.
- Server derives sender identity, business, branch and agent name from authenticated session; never trust client-provided identity.
- Merchant can access only own authorized conversations. Agent access is assignment/queue scoped; super admin can audit all. Internal notes never appear in merchant responses.
- Rules-based intake for technical, loyalty, orders, billing, feature requests and human handoff. No automated financial actions.
- Persistent tickets, messages, assignment history, per-user read cursor, status and audit timestamps. Idempotent message submission.
- Android Admin main navigation includes Chats, unread counts, filters, assignment, reply, resolve/reopen; adaptive tablet layout.
- Push notification to authorized recipients only, generic lock-screen text, tap opens conversation after authentication, deduplicate by message ID; independent sound/channel. Test foreground/background/locked, revoked accounts, logout and cross-tenant attempts.
- Test concurrent assignment, unread cursor races, duplicate retries, internal note isolation, and reply attribution.

## Weekly recaps
- Previous Monday–Sunday Asia/Manila; proposed publication Monday 08:00. Owner-only default.
- Immutable versioned report per business/branch/week; idempotent generation, bounded batches, retries and publication after successful calculation.
- Visual sales trend, top products, loyalty enrollments and redemption, linked repeat buyers, staff/order timing when available; previous-week comparison with denominators and explicit missing-data status.
- Confirmed cash-only financial metrics until online settlement verified; no offline POS inference. No raw customer identities or small demographic cohorts.
- In-app archive and opt-in email; generic push opens authenticated report. No duplicate deliveries.
- Verify week boundaries, zero denominators, branch isolation, missing metrics, failed generation, duplicate runs, notification routing and load.

## Release gates
- Review existing auth, notification and admin UI integration before writing live routes.
- Isolated unit and database tests, Android compile and runtime smoke tests, migration review, explicit production approval.
- Physical tablet test waived by owner; emulator verification preferred and must not be represented as completed if unavailable.
