// Backfills pgvector embeddings for medical records that don't have one yet.
// Usage: npm run embed-records
import { systemPrisma, basePrisma } from '../src/config/prisma.js';
import { embedRecord } from '../src/services/ragService.js';

const rows = await systemPrisma.tx((tx) => tx.$queryRaw`
  SELECT "id" FROM "MedicalRecord" WHERE "embedding" IS NULL AND "deletedAt" IS NULL`);

let ok = 0;
for (const { id } of rows) if (await embedRecord(id)) ok++;
console.log(`Embedded ${ok}/${rows.length} records.`);
await basePrisma.$disconnect();
