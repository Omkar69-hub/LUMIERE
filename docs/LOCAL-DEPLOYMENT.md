# LUMIERE Local Staging Deployment

## Purpose

An isolated, production-mode Docker deployment for local
verification without paid hosting or a public domain.

Website: https://localhost:8443

## Architecture

- React and Vite production frontend
- Caddy HTTPS reverse proxy
- Node.js 22 and Express backend
- PostgreSQL 16
- Prisma 7.10.1 administration tools
- Dedicated proxy and private database networks
- Localhost-only published HTTPS port

The original development database is not shared with staging.

## Prerequisites

- Docker Desktop with Linux containers
- Docker Compose
- PowerShell
- Available host port 8443
- Locally generated staging credentials

Create deploy/.env.local-staging with two independently
generated cryptographically random 32-byte hexadecimal values:

- LUMIERE_STAGING_DB_PASSWORD
- LUMIERE_STAGING_MFA_KEY

Never commit or share this file.

## Build images

```powershell
docker build -f deploy/backend.Dockerfile --target runtime -t lumiere-local-backend:dev .
docker build -f deploy/backend.Dockerfile --target tools -t lumiere-local-tools:dev .
docker build -f deploy/frontend.Dockerfile -t lumiere-local-frontend:dev .
```

## Start deployment

From the repository root:

```powershell
$c = @("compose","-p","lumiere-local-staging","--env-file","deploy/.env.local-staging","-f","deploy/compose.local.yml")

docker @c config --quiet
docker @c up -d --wait postgres
```

Confirm the database identity before applying migrations:

```powershell
docker @c exec -T postgres psql -U lumiere_staging -d lumiere_staging -c "SELECT current_database(), current_user;"
```

Proceed only when the database and user are lumiere_staging.

```powershell
docker @c run --rm --no-deps -T tools npm run db:migrate
docker @c up -d --wait backend frontend
docker @c ps
```

Stop if any command fails.

## HTTPS

Caddy uses its internal certificate authority.

Export only the public root certificate. Verify its fingerprint
before explicitly trusting it for local testing.

Never disable TLS certificate verification.

If the CA is imported into the Windows current-user trusted
root store, remove that exact certificate when no longer needed.

Protect the Caddy data volume because it contains private keys.

## Administrator security

- Use a dedicated staging administrator.
- Bootstrap passwords require at least 16 characters.
- Administrator MFA is mandatory.
- Use admin:create and admin:mfa through the tools container.
- Supply credentials securely, never as literal shell arguments.
- MFA enrollment revokes existing sessions.
- Rotate any exposed MFA secret immediately.

## Proxy security

Caddy uses the dedicated address 10.203.47.2.
Express trusts only that immediate proxy address.

Caddy does not share the database network.
The backend and database have no published host ports.

Rate limiting is currently single-process and in-memory.

## Stop or resume staging

```powershell
docker @c stop
docker @c up -d --wait
```

Never use down -v unless permanent staging data deletion
is explicitly intended.

Do not operate on the original development Compose project.

## Backup and recovery

Create PostgreSQL custom-format backups with pg_dump -Fc.

Store backups outside the repository with restricted access.
Calculate and retain SHA256 checksums.

Verify restoration in a disposable, network-isolated database
before relying on a backup.

Protect the MFA encryption key separately. Database restoration
alone does not recover all deployment secrets.

For application rollback, retain previous image tags and use
a temporary Compose override to select the previous image.

Do not blindly revert database migrations or security fixes.

## Verification record - 2026-12-06

- Backend, frontend and tools images built.
- All 16 Prisma migrations applied.
- HTTPS and reverse proxy smoke tests passed.
- Administrator login and MFA verified.
- Six proxy security regression tests passed.
- Live forwarded-header spoofing test passed.
- Nine production-mode security smoke tests passed.
- Ten manual functional page checks passed.
- Database backup restored with all 24 tables.
- Administrator and MFA audit records recovered.
- Frontend rollback and latest-image restoration passed.

## Known limitations

- Local staging only; not approved for public production.
- Live payments and courier integrations are unavailable.
- External email and WhatsApp services are not configured.
- Simulated COD, shipping and refunds are disabled in production mode.
- Backend rollback has not been exercised.
- Complete disaster recovery and MFA decryption after restore
  have not been verified.
- Public proxy topology and distributed rate limiting need review.
- Windows curl Schannel reported a local CA revocation warning;
  certificate-verified Node.js HTTPS tests passed.
- Independent production security review remains pending.
