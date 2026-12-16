// One-shot database initialisation (docker-compose `db-init`, fresh environments):
// migrations, the unprivileged app role, catalog seed and (optionally) demo data.
// Env: DATABASE_MIGRATION_URL (owner), DATABASE_URL (app role), SEED_DEMO=true|false
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupAppRoleAt } from './setupAppRole.js';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd) => execSync(cmd, { cwd: appDir, stdio: 'inherit', env: process.env });

run('npx prisma migrate deploy');

await setupAppRoleAt(process.env.DATABASE_MIGRATION_URL);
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
