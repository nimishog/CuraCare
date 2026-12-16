// Removes everything created by `npm run loadtest:seed` and by the k6 tests
// themselves (their check-ins, emergencies and sessions belong to load-test
// patients, so they cascade), then deletes loadtest/.data/users.json.
//
//   npm run loadtest:cleanup -- [--yes]
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import env from '../src/config/env.js';
import { systemPrisma as db, basePrisma } from '../src/config/prisma.js';

const LOADTEST_NAME = 'Load Test (k6) - do not use';
const LOGIN_PREFIX = 'LT_';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const dbHost = new URL(env.databaseUrl).hostname;
const isLocal = ['localhost', '127.0.0.1', 'postgres'].includes(dbHost);
if (!isLocal && !process.argv.includes('--yes')) {
  console.error(`Target database: ${dbHost}. Re-run with --yes to delete the load-test data there.`);
  process.exit(1);
}

async function main() {
  const marker = { loginId: { startsWith: LOGIN_PREFIX } };
  const total = await db.user.count({ where: marker });
  // Batches keep each cascading delete (records, intakes, questions, alerts) short.
  let deleted = 0;
  for (;;) {
    const batch = await db.user.findMany({ where: marker, select: { id: true }, take: 1000 });
    if (!batch.length) break;
    const { count } = await db.user.deleteMany({ where: { id: { in: batch.map((u) => u.id) } } });
    deleted += count;
    process.stdout.write(`\r  users deleted: ${deleted}/${total}`);
  }
  if (total) process.stdout.write('\n');

  const hospitals = await db.hospital.deleteMany({ where: { name: LOADTEST_NAME } });
  const departments = await db.department.deleteMany({ where: { name: LOADTEST_NAME } });
  rmSync(join(root, 'loadtest', '.data', 'users.json'), { force: true });
  console.log(`Removed ${deleted} users, ${hospitals.count} hospital, ${departments.count} department on ${dbHost}; deleted the token file.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => basePrisma.$disconnect());
