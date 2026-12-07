# LUMIERE - Founder's Engineering Standards

## 1. Business objective

LUMIERE is an original commercial clothing brand.

It is not a college project, portfolio demonstration
or client assignment.

Build a professional, secure and scalable website
for actual clothing business operations.

Complete and validate the website with real users
before developing Android and iOS applications.

## 2. Industry benchmarking

Study publicly documented engineering and business
practices of established clothing brands:

- Zara
- H&M
- Nike
- Adidas
- The Souled Store
- Bewakoof

Research their customer experience, architecture,
inventory management, infrastructure, logistics,
security, regional operations and scalability.

Distinguish verified information from assumptions.
Never claim knowledge of confidential systems.

Adopt appropriate industry practices without
unnecessary enterprise complexity or expense.

## 3. Architecture principles

- Maintain clearly separated business modules.
- Use a shared backend for website and future apps.
- Maintain authoritative product and inventory data.
- Separate development, staging and production.
- Preserve API compatibility where practical.
- Scale infrastructure based on measured demand.
- Avoid premature microservices and Kubernetes.

## 4. Security requirements

Use applicable OWASP ASVS Level 2 requirements
as the application security verification baseline.

- Secure password hashing.
- Mandatory administrator MFA.
- Secure authentication and session management.
- Server-side authorization and ownership checks.
- Input validation and parameterized database queries.
- Protection against XSS, CSRF and injection.
- Rate limiting and automated abuse prevention.
- Secure file upload validation.
- Least-privilege access.
- Dependency vulnerability monitoring.
- Security audit records.
- Secure credential storage and rotation.
- Never expose sensitive information in logs.

Security requirements must be verified, not assumed.

## 5. Database protection

- No publicly exposed production database ports.
- Separate administrator, migration and runtime roles.
- Restrict application database permissions.
- Encrypt sensitive information where appropriate.
- Protect database traffic across trust boundaries.
- Maintain encrypted off-site backups.
- Regularly verify backup restoration.
- Define customer data retention and deletion policies.

## 6. Commercial transaction integrity

- Calculate prices on the server.
- Verify stock before confirming orders.
- Validate coupons and discounts.
- Prevent duplicate orders, payments and refunds.
- Verify payment provider signatures.
- Reconcile payments and settlements.
- Maintain reliable inventory movement records.
- Never store payment card CVVs or banking OTPs.
- Clearly distinguish test and live transactions.

## 7. Infrastructure security

- HTTPS for all public customer connections.
- Private database networks.
- Restricted administrator and server access.
- Non-root application containers where practical.
- Firewall and reverse proxy protection.
- CDN, WAF and DDoS protection when appropriate.
- Operating system and dependency security updates.
- Monitoring and incident response procedures.
- Tested backup and rollback procedures.

## 8. Customer experience

- Premium and consistent clothing brand identity.
- Mobile-first responsive shopping experience.
- Accessible and understandable interfaces.
- Accurate product information and size guides.
- Fast and reliable product discovery.
- Simple checkout and order tracking.
- Clear return, refund and support processes.

## 9. Development acceptance criteria

Every major feature must include:

1. Business requirements.
2. Relevant industry research.
3. Architecture and database impact review.
4. Security and privacy risk assessment.
5. Implementation.
6. Functional and failure scenario testing.
7. Authorization and security testing.
8. Regression verification.
9. Documentation of limitations.
10. Verified Git checkpoint.

Do not classify untested functionality as complete.

## 10. Commercial launch requirements

Before accepting real customer orders:

- Verify actual payment and courier integrations.
- Verify transactional email delivery.
- Complete applicable legal and privacy requirements.
- Complete independent security assessment.
- Conduct performance and load testing.
- Verify production monitoring and recovery.
- Complete controlled customer beta testing.
- Resolve critical and high-risk security findings.

## 11. Growth strategy

First complete the commercial website locally.

Defer hosting, domain registration and Cloudflare
activation until required for external website testing.

Collect real user feedback and validate the business.

Develop mobile applications after website validation.

Introduce regional infrastructure, multiple warehouses,
advanced analytics and physical retail integration
when justified by business growth.

## 12. Current infrastructure limitations

Production infrastructure preparation is preserved
separately on deployment/production-prep.

Public deployment, live commercial services,
complete disaster recovery and independent security
verification remain pending.

No public launch is authorized by this document.

## Founder's principle

Customer trust, security, commercial reliability and
long-term business sustainability take priority
over development speed.
