-- Replace Firebase Auth with sign-in handled by the API: password hashes on
-- User and server-side sessions (random tokens stored as SHA-256 hashes).

-- AlterTable
ALTER TABLE "User" ADD COLUMN "email" TEXT,
ADD COLUMN "passwordHash" TEXT,
ADD COLUMN "failedLogins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lockedUntil" TIMESTAMP(3);

-- Existing password accounts keep their sign-in email. Their passwords lived
-- in Firebase and cannot be migrated: they set a new one with "Forgot password".
-- Platform admins had no profile row; recreate them with `npm run create-admin`.
UPDATE "User" u SET "email" = lower(d."email") FROM "DoctorProfile" d WHERE d."userId" = u."id";
UPDATE "User" u SET "email" = lower(h."email") FROM "HospitalAdminProfile" h WHERE h."userId" = u."id";

-- DropIndex
DROP INDEX "User_firebaseUid_idx";

-- DropIndex
DROP INDEX "User_firebaseUid_key";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "firebaseUid";

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateTable
CREATE TABLE "AuthSession" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_tokenHash_key" ON "AuthSession"("tokenHash");

-- CreateIndex
CREATE INDEX "AuthSession_userId_idx" ON "AuthSession"("userId");

-- CreateIndex
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sessions are internal: only the API's system context may read or write them.
ALTER TABLE "AuthSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuthSession" FORCE ROW LEVEL SECURITY;
CREATE POLICY system_only ON "AuthSession" FOR ALL
  USING (app_role() = 'system') WITH CHECK (app_role() = 'system');
