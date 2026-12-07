-- LUMIERE production database permission configuration.
-- Execute as lumiere_migrator after successful migrations.
-- Requires pre-created, separately provisioned database roles.
-- Execute with psql -v ON_ERROR_STOP=1.

BEGIN;

DO $$
BEGIN
    IF current_database() <> 'lumiere_production' THEN
        RAISE EXCEPTION 'Unsafe database target';
    END IF;

    IF current_user <> 'lumiere_migrator' THEN
        RAISE EXCEPTION 'Unexpected migration role';
    END IF;
END
$$;

REVOKE CONNECT, TEMPORARY
ON DATABASE lumiere_production FROM PUBLIC;

REVOKE ALL PRIVILEGES
ON DATABASE lumiere_production FROM lumiere_app;

GRANT CONNECT
ON DATABASE lumiere_production TO lumiere_app;

REVOKE CREATE ON SCHEMA public
FROM PUBLIC, lumiere_app;

GRANT USAGE ON SCHEMA public TO lumiere_app;

GRANT SELECT, INSERT, UPDATE, DELETE
ON ALL TABLES IN SCHEMA public
TO lumiere_app;

GRANT USAGE, SELECT
ON ALL SEQUENCES IN SCHEMA public
TO lumiere_app;

-- Application must not modify or inspect migration history.
REVOKE ALL PRIVILEGES
ON TABLE public._prisma_migrations
FROM lumiere_app;

COMMIT;
