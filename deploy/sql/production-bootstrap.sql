-- LUMIERE production database bootstrap.
-- Run once as lumiere_dbadmin against a fresh database.
-- Passwords must be supplied through the environment.

\set ON_ERROR_STOP on

\getenv migration_password LUMIERE_PRODUCTION_DB_MIGRATION_PASSWORD
\getenv app_password LUMIERE_PRODUCTION_DB_APP_PASSWORD

BEGIN;

DO $$
BEGIN
    IF current_database() <> 'lumiere_production'
       OR current_user <> 'lumiere_dbadmin' THEN
        RAISE EXCEPTION 'Unsafe bootstrap target';
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_roles
        WHERE rolname IN ('lumiere_migrator', 'lumiere_app')
    ) THEN
        RAISE EXCEPTION 'Database roles already exist';
    END IF;
END
$$;

SELECT (
    :'migration_password' ~ '^[a-f0-9]{64}$'
    AND :'app_password' ~ '^[a-f0-9]{64}$'
    AND :'migration_password' <> :'app_password'
) AS credentials_valid
\gset

\if :credentials_valid

SELECT format(
    'CREATE ROLE lumiere_migrator LOGIN
     NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
     NOREPLICATION NOBYPASSRLS PASSWORD %L',
    :'migration_password'
)
\gexec

SELECT format(
    'CREATE ROLE lumiere_app LOGIN
     NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
     NOREPLICATION NOBYPASSRLS PASSWORD %L',
    :'app_password'
)
\gexec

\else

DO $$
BEGIN
    RAISE EXCEPTION 'Invalid database credentials';
END
$$;

\endif

ALTER DATABASE lumiere_production
OWNER TO lumiere_migrator;

REVOKE CONNECT, TEMPORARY
ON DATABASE lumiere_production FROM PUBLIC;

COMMIT;
