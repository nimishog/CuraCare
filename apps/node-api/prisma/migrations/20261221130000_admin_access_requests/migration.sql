-- Requests to become a platform admin (see AdminAccessRequest in schema.prisma).

-- CreateEnum
CREATE TYPE "AdminRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "AdminAccessRequest" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "AdminRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requestIp" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decisionNote" TEXT,
    "userId" TEXT,

    CONSTRAINT "AdminAccessRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdminAccessRequest_status_createdAt_idx" ON "AdminAccessRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AdminAccessRequest_email_idx" ON "AdminAccessRequest"("email");

-- AddForeignKey
ALTER TABLE "AdminAccessRequest" ADD CONSTRAINT "AdminAccessRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminAccessRequest" ADD CONSTRAINT "AdminAccessRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Internal table: only the system context reads or writes it (the API's
-- admin and auth actions run there). No role sees it through its own context.
ALTER TABLE "AdminAccessRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdminAccessRequest" FORCE ROW LEVEL SECURITY;
CREATE POLICY system_only ON "AdminAccessRequest" FOR ALL
  USING (app_role() = 'system') WITH CHECK (app_role() = 'system');
