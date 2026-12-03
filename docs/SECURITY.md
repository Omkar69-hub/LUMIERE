# Security status

Implemented in source (not independently verified): Argon2id; hashed opaque sessions and reset/verification tokens; cookie flags; same-origin mutation check; Helmet; strict input schemas; rate limiting per IP in a single process; database uniqueness; owner-scoped addresses; admin role checks; logout and password-reset session revocation. No OAuth or OTP is simulated.

Before release: run integration and browser tests; review concurrent login/reset and token issuance, distributed rate limiting, account-based throttles and email timing leakage; add token/session cleanup, security logging without secrets, dependency audit, HTTPS reverse proxy, production CSP, backup/restore and external security review. Verification is not required to sign in; future checkout and sensitive flows must define and enforce verification policy. SMTP delivery requires credentials and verification. Terms are a draft. No production readiness claim.

## CI evidence — 25 November 2026
Baseline run 45606858872 succeeded: build, database migration and one auth integration test. npm install reported six high severity dependency vulnerabilities; package identities are not yet known. Added an explicit high-severity audit gate. This is a release blocker. Login session issuance now compares the verified password hash under a user row lock; reset locks the account before token consumption. Expanded test source covers expired sessions and revoked cookie replay. New code awaits CI. Production email, distributed abuse prevention, browser accessibility, full security review remain pending.

## Dependency remediation
Run 45607283249 passed both functional suites and failed npm audit. Findings: Prisma config dependencies deepmerge-ts and effect, Nodemailer, and Zod. Upgraded to the patched versions recommended by that audit (Prisma 7.10.1, Nodemailer 10.6.1, Zod 4.6.7), migrated Prisma configuration and PostgreSQL driver according to the Prisma 7 upgrade guide, disabled mail file/URL content access. Existing SQL migrations remain unchanged. Audit and regression verification required before claiming remediation.

Run 45607856945: build, migrations and tests passed after the Prisma 7 upgrade; audit still identified effect <=3.22.0 via Prisma config (3 high-severity dependency-tree entries). Root npm override pins effect to 3.22.1, the patched version in https://github.com/Effect-TS/effect/security/advisories/GHSA-7589-6fvf-x4pw. Full audit and regression checks remain required. Remove override when upstream resolves to a safe version.

Run 45608056976 dependency-audit job passed with zero reported vulnerabilities. Previous shopping integration job also passed. Checkout uses verified-email gating, owner-scoped address and order lookup, database stock reservation and price validation, HMAC signatures and server-side captured-payment reconciliation. Provider create claim is single-use; ambiguous results are held for manual reconciliation. No live keys accepted. Pending: real Razorpay sandbox execution, reconciliation/admin tooling, abandonment and refund handling, concurrency tests, browser QA, SMTP, legal and tax/shipping policy.

Admin milestone: server-derived roles, customer-only suspend/restore with session revocation, no role editing, paid-only sequential fulfillment, protected order cancellation and payment reconciliation, audit events for customer/order actions. Catalog audit coverage and full admin browser verification remain pending. Admin bootstrap is local-only and never promotes an existing account. MFA and production admin policies remain release blockers.

Part B visual phase: existing /auth endpoints and cookie architecture preserved. Forms use semantic labels, password toggles, inline field errors, confirmation validation and request locks, and update session only on successful API response. No artificial OTP or OAuth. Real email delivery, MFA, full rate-limit/CSRF/cookie and accessibility review remain required. Password guidance reflects length, not a verified entropy score.

Admin TOTP: encrypted per-account secrets, replay-protected counter, rate-limited verification bound to the current session, 12-hour maximum step-up, production fail-closed, local-only enrollment and session revocation. Development without enrolled MFA remains supported unless strict flag enabled. New tests pending; distributed throttling and key rotation operational procedures still required.

Final QA hardening: bind API to loopback by default, no-store on webhook responses, explicit oversized-body/unsupported-encoding handling, email verification token consumption uses the same account row lock as password reset, reject stale account data after failed session refetch. Development robots and metadata explicitly prohibit indexing. No claim of production security certification.

## Development baseline security review - 3 December 2026

- Local dependency audit: zero reported vulnerabilities in both full and production-only npm audits after updating cross-spawn to 7.1.2.
- Post-remediation backend regression: 24 passed, zero failed or skipped.
- Production requires an HTTPS application origin, secure session cookies and admin MFA.
- Same-origin mutation checks, Helmet, API no-store headers and request limits remain enabled.
- Manual COD refund approval and simulated settlement enforce authorization, inspection eligibility, amount validation and idempotency.
- Refund notifications are restricted to the verified account owner matching the configured test recipient.
- Uncertain notification deliveries enter manual review without automatic resending.
- Test COD, simulated refunds, mock shipping, test documents and order notification delivery are restricted from production operation.
- Razorpay accepts complete test-mode credentials only.
- Environment files are ignored by Git; the tracked filename scan found no matching sensitive files.

### Outstanding security and release requirements

- Configure and verify production HTTPS, reverse proxy, CSP and trusted client IP handling.
- Implement distributed abuse prevention and account-based throttling.
- Establish secret rotation, MFA recovery, monitoring and incident response procedures.
- Complete independent security review.
- Review PostgreSQL query concurrency before upgrading to pg 9. The current warning originates through the Prisma PostgreSQL adapter; all current backend tests pass.
- Retain Prisma 7.10.1 and the tested dependency lockfile for this baseline.

No production security certification or public commercial launch is authorized.
