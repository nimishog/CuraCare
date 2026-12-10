CREATE EXTENSION IF NOT EXISTS vector;

-- DropIndex
DROP INDEX "MedicalRecord_patientId_idx";

-- AlterTable
ALTER TABLE "MedicalRecord" ADD COLUMN     "embeddedAt" TIMESTAMP(3),
ADD COLUMN     "embedding" vector(768),
ADD COLUMN     "treatment" TEXT,
ADD COLUMN     "visitDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "OtpCode" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "requestIp" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtpCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationTicket" (
    "tokenHash" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationTicket_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "WsConnection" (
    "connectionId" TEXT NOT NULL,
    "userId" TEXT,
    "rooms" TEXT[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WsConnection_pkey" PRIMARY KEY ("connectionId")
);

-- CreateIndex
CREATE INDEX "OtpCode_email_purpose_createdAt_idx" ON "OtpCode"("email", "purpose", "createdAt");

-- CreateIndex
CREATE INDEX "OtpCode_requestIp_createdAt_idx" ON "OtpCode"("requestIp", "createdAt");

-- CreateIndex
CREATE INDEX "WsConnection_rooms_idx" ON "WsConnection" USING GIN ("rooms");

-- CreateIndex
CREATE INDEX "WsConnection_expiresAt_idx" ON "WsConnection"("expiresAt");

-- CreateIndex
CREATE INDEX "MedicalRecord_patientId_visitDate_idx" ON "MedicalRecord"("patientId", "visitDate");


-- Approximate nearest-neighbour index for RAG retrieval (cosine distance)
CREATE INDEX "MedicalRecord_embedding_hnsw_idx" ON "MedicalRecord" USING hnsw ("embedding" vector_cosine_ops);

-- =========================================================================
-- Row-Level Security
--
-- Every request runs with transaction-local settings made by the API:
--   app.role        'patient' | 'doctor' | 'admin' | 'system'
--   app.user_id     User.id
--   app.patient_id  PatientProfile.id (patients only)
-- With no settings (role NULL) every policy fails, so access is denied by
-- default. Patients can only ever see rows that belong to them, even if an
-- API route has a logic bug. FORCE applies the policies to the table owner
-- too (superusers still bypass RLS, so the app must not connect as one).
-- =========================================================================

CREATE OR REPLACE FUNCTION app_role() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.role', true), '') $$;
CREATE OR REPLACE FUNCTION app_user_id() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.user_id', true), '') $$;
CREATE OR REPLACE FUNCTION app_patient_id() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.patient_id', true), '') $$;

-- Patient-scoped tables: staff (doctor/system) full access, admin read-only,
-- patients only their own rows.
DO $$
DECLARE
  t text;
  patient_rule text;
  rules jsonb := jsonb_build_object(
    'User',                 '"id" = app_user_id()',
    'PatientProfile',       '"id" = app_patient_id()',
    'IntakeSession',        '"patientId" = app_patient_id()',
    'MedicalRecord',        '"patientId" = app_patient_id()',
    'PatientHospital',      '"patientId" = app_patient_id()',
    'SessionQuestion',      'EXISTS (SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId" AND s."patientId" = app_patient_id())',
    'EmergencyAlert',       'EXISTS (SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId" AND s."patientId" = app_patient_id())',
    'PrescriptionDocument', 'EXISTS (SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId" AND s."patientId" = app_patient_id())'
  );
BEGIN
  FOR t, patient_rule IN SELECT key, value #>> '{}' FROM jsonb_each(rules) LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY staff_all ON %I FOR ALL
                      USING (app_role() IN ('system', 'doctor'))
                      WITH CHECK (app_role() IN ('system', 'doctor'))$p$, t);
    EXECUTE format($p$CREATE POLICY admin_read ON %I FOR SELECT USING (app_role() = 'admin')$p$, t);
    EXECUTE format($p$CREATE POLICY patient_own ON %I FOR ALL
                      USING (app_role() = 'patient' AND %s)
                      WITH CHECK (app_role() = 'patient' AND %s)$p$, t, patient_rule, patient_rule);
  END LOOP;
END $$;

-- Internal tables: only the API's system context may touch them.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['OtpCode', 'RegistrationTicket', 'WsConnection'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY system_only ON %I FOR ALL
                      USING (app_role() = 'system') WITH CHECK (app_role() = 'system')$p$, t);
  END LOOP;
END $$;
