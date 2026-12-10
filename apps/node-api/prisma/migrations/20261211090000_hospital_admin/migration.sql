-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'HOSPITAL_ADMIN';

-- CreateTable
CREATE TABLE "HospitalAdminProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "hospitalId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HospitalAdminProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HospitalAdminProfile_userId_key" ON "HospitalAdminProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "HospitalAdminProfile_email_key" ON "HospitalAdminProfile"("email");

-- CreateIndex
CREATE INDEX "HospitalAdminProfile_hospitalId_idx" ON "HospitalAdminProfile"("hospitalId");

-- AddForeignKey
ALTER TABLE "HospitalAdminProfile" ADD CONSTRAINT "HospitalAdminProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HospitalAdminProfile" ADD CONSTRAINT "HospitalAdminProfile_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hospital-admin RLS context: app.role = 'hospital_admin', app.hospital_id = their hospital.
-- Read-only, limited to rows of their own hospital (operational data, no patient profiles).
CREATE OR REPLACE FUNCTION app_hospital_id() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.hospital_id', true), '') $$;

CREATE POLICY hospital_read ON "IntakeSession" FOR SELECT
  USING (app_role() = 'hospital_admin' AND "hospitalId" = app_hospital_id());
CREATE POLICY hospital_read ON "MedicalRecord" FOR SELECT
  USING (app_role() = 'hospital_admin' AND "hospitalId" = app_hospital_id());
CREATE POLICY hospital_read ON "EmergencyAlert" FOR SELECT
  USING (app_role() = 'hospital_admin' AND EXISTS (
    SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId" AND s."hospitalId" = app_hospital_id()));
