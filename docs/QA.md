# Quality assurance and release gates

Baseline run 45611171388 passed builds, migrations, API suites, desktop/mobile browser suites and dependency audit. New QA commits require their own green run; use Actions as source of truth.

## Automated coverage
- Registration, duplicate prevention, login/logout, protected routes, profile persistence, password recovery and verification through test mailer, session revocation, authorization and CSRF.
- Catalog, stock, cart/wishlist ownership, order reservation, captured-payment verification and refunds with injected test gateway, coupon and return transitions, admin MFA and audit, customer support.
- Chromium desktop/mobile UI: account journeys, public navigation, reduced motion, filters, metadata, horizontal overflow, keyboard focus, admin product publication, shopping and support. Newly added browser tests are unverified until CI finishes.
- CI uploads synthetic screenshots and failure traces. No live customer records or credentials in evidence.

## Manual verification before any release
- Review actual screenshots at 320, 390, 768, 1024 and 1440 px; keyboard-only, screen-reader and contrast checks; Safari/Firefox; zoom to 200%; motion preference.
- Measure LCP, CLS and INP with real approved images and realistic catalog sizes; check slow-network and error states. No performance score claimed without measurement.
- Validate real SMTP in sandbox, test Razorpay payment/refund and webhook delivery, actual Cloudinary upload and dimension/moderation policy.
- Verify HTTPS production cookies/CSP, trusted reverse proxy settings, rate limits across instances, backups and restore, secret rotation, admin MFA enrollment and recovery, security review.
- Finalize merchant identity, privacy/data retention/rights, consent withdrawal, commercial tax/shipping/returns policies, support operations and licensed product assets.
- Reproducible dependency lockfile, deployment configuration and indexing approval required before release. No deployment authorized.

## Bundle budget
Baseline hardened build run 45611604449: main JS 130.85 kB gzip, main CSS 6.06 kB gzip, 11 backend tests and 6 browser tests passed. Lazy secondary pages and manifest-based initial asset budget (150 KiB gzip JS, 30 KiB CSS) added to CI. Not a Core Web Vitals score. New results pending.

## Local development baseline - 3 December 2026

- Database: all 16 migrations successfully applied to an isolated QA database.
- Database backup and isolated restoration verified.
- Backend regression after dependency remediation: 24/24 passed.
- Earlier frontend unit regression: 5/5 passed.
- Earlier Chromium browser regression: 16/16 passed across desktop and mobile emulation.
- Accessibility: 86 successful selected checkpoints, including overlapping coverage. No automated WCAG compliance certification is claimed.
- Remaining accessibility limitations include inconclusive contrast checks and full screen-reader verification.
- Production-mode frontend build is enforced independently of the parent NODE_ENV.
- Initial compressed bundle: approximately 120 KiB JavaScript and 6 KiB CSS, within budget.
- Local performance measurements completed; production Core Web Vitals remain unverified.
- Development robots and noindex metadata remain enabled.
- COD refund approval and simulated settlement verified manually.
- Refund approval and settlement test emails received successfully.
- Full and production-only npm audits reported zero vulnerabilities.

### Outstanding release gates

- Final frontend and browser regression after dependency remediation.
- Green CI run for the new baseline commit.
- Real payment onboarding, actual refund payouts and courier integration.
- Production order notifications and verified WhatsApp integration.
- Final legal, privacy, tax, shipping and returns policies.
- Production deployment, monitoring, backups and security verification.
- Production SEO metadata, canonical URLs and sitemap.
- Real-device, cross-browser and production performance testing.

The current milestone is a stable development baseline. Future frontend redesign work must preserve backend contracts and undergo regression testing.

### Final local regression - 3 December 2026

- Backend: 24/24 passed.
- Frontend: 5/5 passed.
- Chromium desktop: 8/8 passed.
- Chromium mobile emulation: 8/8 passed.
- Total: 45/45 passed, zero failures or skips.
- Backend and production-mode frontend builds passed.
- Initial gzip bundle budget passed: JavaScript 120 KiB, CSS 6 KiB.
- PostgreSQL deprecation warning remains a documented compatibility concern.
- Final local regression gate is complete.
- GitHub CI verification and production release gates remain pending.
