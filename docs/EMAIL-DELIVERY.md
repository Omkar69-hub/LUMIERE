# LUMIERE - Transactional Email Delivery

## Status - December 9, 2026

Local email infrastructure and security implementation completed.
Production email delivery is not approved for commercial launch.

## Authentication emails

- Branded account verification and password recovery.
- HTML and plain-text email formats.
- Trusted origin and authentication link validation.
- No external tracking assets in authentication emails.
- Hashed, expiring, single-use authentication tokens.
- Password reset revokes existing sessions.
- Failed email submission removes newly generated tokens.
- Generic password recovery response.
- Previously issued valid tokens remain usable when delivery is disabled.

## Production authentication activation

AUTH_EMAIL_PRODUCTION_ENABLED defaults to false or unset.

- Production delivery requires explicit activation.
- Activation outside production is rejected.
- Unknown or missing environments cannot initialize the configured mailer.
- Invalid activation values are rejected.
- Production activation requires nonblank SMTP configuration.
- Invalid SMTP ports are rejected.
- Local HTTPS staging explicitly disables authentication email delivery.
- Development and test retain existing configured SMTP behavior.

When email delivery is disabled:

- Registration remains available.
- Login remains available.
- No new email authentication tokens are created.
- Password recovery and verification resend return HTTP 503.

Sender initialization is not proof of connectivity or inbox delivery.
Public commercial launch requires working account verification and recovery.

## Commerce notification infrastructure

- Six order notification events.
- Seven return notification events.
- Six refund notification events.
- Explicit test-mode disclosures.
- Verified and allowlisted test email recipient.
- Trusted website origin validation.
- Transactional notification creation.
- Duplicate notification prevention.
- Uncertain sends are routed to REVIEW.
- No automatic retry after uncertain provider acceptance.

## Shared SMTP security

- Centralized SMTP transport.
- Implicit TLS on port 465.
- Required STARTTLS on other configured ports.
- TLS certificate verification.
- Connection, greeting and socket timeouts.
- Filesystem and URL access disabled.
- Explicit message field allowlist.
- Exactly one matching accepted recipient required.

Provider acceptance does not guarantee inbox delivery.

## Notification delivery safeguards

- Test processing restricted to development and test environments.
- Unsafe test notification startup configuration is rejected.
- Migration 17 introduces TEST/LIVE classification.
- Existing records are classified as TEST.
- Database constraint rejects LIVE creation and conversion.
- Worker selection, claiming and status updates target TEST records.
- Production commerce delivery remains disabled.

Do not remove the TEST-only constraint without an approved
live transaction and notification architecture.

## Administrator monitoring

GET /api/admin/notifications

- Read-only endpoint.
- Administrator authorization and existing MFA enforcement.
- TEST records only.
- Status and channel filters.
- Pagination and summary counts.
- No customer email addresses or authentication secrets returned.
- No notification retry or mutation endpoint.

Administrator monitoring frontend remains pending.

## Historical notification audit - December 9, 2026

Total email notifications: 57.
TEST records: 57.
LIVE records: 0.

ACCEPTED: 45.
REVIEW: 12.
PENDING: 0.
SENDING: 0.
SKIPPED: 0.

Refund notification records: 4.

- COD approval: 1 ACCEPTED, 1 REVIEW.
- Simulated COD settlement: 2 ACCEPTED.

Historical acceptance rate: 78.9 percent.
Historical review rate: 21.1 percent.

These are application-recorded statuses, not confirmed inbox delivery.

The cause of previously missing refund emails is unverified.
Do not automatically resend REVIEW records.

## Known issue - December 8, 2026

Password recovery test emails were blocked by Avast Mail Shield.

Detection: HTML:Phishing-FIT [Phish]
SMTP rejection: 554 Infected message

Avast quarantine and security reports confirmed the detection.
A suspected false positive was submitted to Avast for analysis.
Resolution remains unverified.

Account verification email was previously received in Gmail.
Both authentication email MIME structures were validated.

## Verification evidence

- 85 automated backend tests passed locally.
- All 17 database migrations successfully applied.
- Six isolated SQL migration security checks passed.
- Database backup successfully restored in isolation.
- Original table row counts preserved.
- Historical notification checksum preserved.
- Backend and frontend builds passed at tested checkpoints.
- Initial compressed JavaScript: 120 KiB.
- Initial compressed CSS: 6 KiB.

Security checkpoints:

- 962f872: Centralized SMTP security.
- 7fadbef: Test-only notification safeguards.
- d305d3a: CI regression correction.
- b534446: Explicit production authentication email activation.

GitHub Actions workflow Verify foundation #68:

- Desktop testing: passed.
- Mobile testing: passed.
- Dependency audit: passed.
- Total duration: 2 minutes 9 seconds.

Automated tests use synthetic or mocked delivery.
They do not certify actual production inbox delivery.

## Outstanding launch requirements

- Resolve Avast password recovery rejection.
- Verify actual SMTP delivery after transport refactor.
- Verify password recovery inbox delivery.
- Verify order, return and refund inbox delivery.
- Verify production sender domain ownership.
- Configure SPF, DKIM and DMARC.
- Validate email rendering on desktop and mobile clients.
- Establish bounce and complaint monitoring.
- Investigate historical REVIEW notifications.
- Establish genuine live transaction provenance.
- Maintain separation of historical TEST and future LIVE records.
- Define delivery reconciliation procedures.
- Evaluate recovery timing-based account enumeration.
- Investigate PostgreSQL driver deprecation warnings.
- Validate notification monitoring at higher volumes.
- Complete independent security and commercial launch reviews.
- Reconcile email settings with final production deployment configuration.

## Security policy

Do not disable antivirus or TLS verification.
Do not add security exceptions to bypass detection.
Do not expose credentials, customer data or authentication tokens.
Do not automatically retry uncertain notification deliveries.

Successful account verification and password recovery delivery
remain mandatory commercial launch requirements.

Production email readiness remains unverified.
