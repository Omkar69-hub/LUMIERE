# LUMIERE - Transactional Email Delivery

## Verified functionality

- Branded account verification emails.
- Branded password recovery emails.
- Trusted origin and authentication link validation.
- HTML and plain-text email rendering.
- Secure SMTP transport.
- Provider acceptance validation.
- 21 automated authentication tests passed.
- Verification email received in Gmail.
- Both email MIME structures validated.

## Known issue - December 8, 2026

Password recovery test emails were blocked by Avast Mail Shield.

Detection: HTML:Phishing-FIT [Phish]
SMTP rejection: 554 Infected message

Avast quarantine and security reports confirmed the detection.

A suspected false positive was submitted to Avast for analysis.

## Pending requirements

- Avast detection resolution.
- Successful password recovery inbox delivery.
- Mobile email rendering verification.
- Production sender domain verification.
- SPF, DKIM and DMARC configuration.
- Bounce monitoring and delivery reliability.

## Security policy

Do not disable antivirus or TLS verification.
Do not add security exceptions to bypass detection.
Do not expose credentials or authentication tokens.

Production email readiness remains unverified.

Successful password recovery delivery is a mandatory
commercial launch requirement.
