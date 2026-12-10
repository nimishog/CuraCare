// Creates (or with --reset, recreates) the test database: migrations, RLS
// policies, the unprivileged app role, and catalog seed data.
// Usage: npm run test:db [-- --reset]
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = new URL(process.env.DATABASE_MIGRATION_URL);
const dbName = target.pathname.slice(1);
if (!/test/.test(dbName)) throw new Error(`Refusing to touch "${dbName}": test database names must contain "test".`);

const adminUrl = new URL(target);
adminUrl.pathname = '/postgres';
adminUrl.search = '';

const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
if (process.argv.includes('--reset')) {
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
}
const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName])).rowCount;
if (!exists) await admin.query(`CREATE DATABASE "${dbName}"`);
await admin.end();
console.log(`${exists ? 'Using' : 'Created'} database ${dbName}`);

execSync('npx prisma migrate deploy', { cwd: appDir, stdio: 'inherit', env: process.env });

const db = new pg.Client({ connectionString: target.toString().replace(/\?schema=public$/, '') });
await db.connect();
await db.query(readFileSync(join(appDir, 'scripts', 'setup-app-role.sql'), 'utf8'));
await db.end();
console.log('App role ready (RLS enforced for curacare_app).');
