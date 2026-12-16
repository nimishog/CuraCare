-- Daily AI request counters: one row per user per day ("user:<id>"), plus a
-- platform-wide "total". Stored in Postgres so the limits hold across every
-- Lambda instance (an in-memory counter would reset per instance).

-- CreateTable
CREATE TABLE "AiUsage" (
    "key" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("key","day")
);

-- Internal: only the API's system context.
ALTER TABLE "AiUsage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiUsage" FORCE ROW LEVEL SECURITY;
CREATE POLICY system_only ON "AiUsage" FOR ALL
  USING (app_role() = 'system') WITH CHECK (app_role() = 'system');
