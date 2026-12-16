// Creates (or updates) the unprivileged role the API connects as, so row-level
// security applies, and grants it the tables. Idempotent: the deploy workflow
// runs it after every migration.
//
//   DATABASE_MIGRATION_URL=<owner URL> [APP_DB_PASSWORD=…] node scripts/setupAppRole.js
//   (npm run db:setup-role)
//
// APP_DB_PASSWORD is required for anything but a local database. Then set
// DATABASE_URL to postgresql://curacare_app:<password>@<host>/<db> (Neon: the
// pooled "-pooler" host). The API refuses to start as a superuser or a role
// with BYPASSRLS (src/config/prisma.js), so a wrong DATABASE_URL fails loudly.
import pg from 'pg';
import { pathToFileURL } from 'node:url';

export const APP_ROLE = 'curacare_app';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', 'postgres'];

/** Runs the role setup on a connected owner client. */
export async function setupAppRole(client, password) {
  const exists = (await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [APP_ROLE])).rowCount > 0;
  const pw = client.escapeLiteral(password);
  if (exists) {
    // Only login and password: changing SUPERUSER/BYPASSRLS on an existing role
    // needs a real superuser, which managed owners (e.g. Neon's) are not.
    await client.query(`ALTER ROLE ${APP_ROLE} WITH LOGIN PASSWORD ${pw}`);
  } else {
    await client.query(`CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD ${pw}`);
  }
  const { rows: [role] } = await client.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1', [APP_ROLE]);
  if (role.rolsuper || role.rolbypassrls) {
    throw new Error(`Role ${APP_ROLE} can bypass row-level security (superuser or BYPASSRLS); recreate it without those attributes.`);
  }
  for (const sql of [
    `GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`,
    `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${APP_ROLE}`,
    // Tables created by later migrations (run as this same owner) are granted automatically.
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP_ROLE}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${APP_ROLE}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ${APP_ROLE}`,
  ]) {
    await client.query(sql);
  }
  return exists ? 'updated' : 'created';
}

/** Connects with an owner URL and sets the role up; the password defaults to a dev value only locally. */
export async function setupAppRoleAt(ownerUrl, password = process.env.APP_DB_PASSWORD) {
  const url = new URL(ownerUrl);
  if (!password) {
    if (!LOCAL_HOSTS.includes(url.hostname)) throw new Error('APP_DB_PASSWORD is required for a non-local database.');
    password = 'curacare_app';
  }
  url.searchParams.delete('schema'); // Prisma-only parameter
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return await setupAppRole(client, password);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (await import('dotenv')).config(); // apps/node-api/.env, if present
  try {
    if (!process.env.DATABASE_MIGRATION_URL) throw new Error('Set DATABASE_MIGRATION_URL (the owner connection string).');
    const result = await setupAppRoleAt(process.env.DATABASE_MIGRATION_URL);
    console.log(`Role ${APP_ROLE} ${result} (no superuser, no BYPASSRLS): row-level security applies to it.`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
