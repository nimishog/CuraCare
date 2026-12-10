// One-shot database initialisation (docker-compose `db-init`, fresh environments):
// migrations, the unprivileged app role, catalog seed and (optionally) demo data.
// Env: DATABASE_MIGRATION_URL (owner), DATABASE_URL (app role), SEED_DEMO=true|false
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd) => execSync(cmd, { cwd: appDir, stdio: 'inherit', env: process.env });

run('npx prisma migrate deploy');

const db = new pg.Client({ connectionString: process.env.DATABASE_MIGRATION_URL.replace(/\?schema=public$/, '') });
await db.connect();
await db.query(readFileSync(join(appDir, 'scripts', 'setup-app-role.sql'), 'utf8'));
await db.end();
console.log('App role ready.');

run('node scripts/seed.js');

if (process.env.SEED_DEMO === 'true') {
  // Demo records are embedded for RAG, which needs the AI service: wait for it.
  const url = (process.env.AI_SERVICE_URL || 'http://localhost:8001').replace(/\/+$/, '');
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${url}/health`).then((r) => r.ok).catch(() => false)) break;
    if (i === 59) console.warn(`AI service at ${url} not reachable; demo records won't be embedded (run npm run embed-records later).`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  run('node scripts/seedDemo.js');
}
