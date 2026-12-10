import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Migrations run as the schema owner (DATABASE_MIGRATION_URL, e.g. Neon's direct
// non-pooled URL). The app itself connects with DATABASE_URL, a role that is
// subject to row-level security.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL,
  },
});
