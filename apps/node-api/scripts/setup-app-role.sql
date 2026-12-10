-- Creates the unprivileged role the API connects as, so row-level security
-- applies. Run once as the database owner (psql "$DATABASE_MIGRATION_URL" -f ...).
-- Not needed on Neon if the app connects as the (non-superuser) owner role,
-- because the tables use FORCE ROW LEVEL SECURITY.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'curacare_app') THEN
    CREATE ROLE curacare_app LOGIN PASSWORD 'curacare_app' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO curacare_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO curacare_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO curacare_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO curacare_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO curacare_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO curacare_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO curacare_app;
