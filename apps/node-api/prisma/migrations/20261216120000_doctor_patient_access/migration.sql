-- Doctors see only their own patients.
--
-- A doctor may see a patient once there is a care relationship: a check-in
-- assigned to them, a visit record they wrote, a verified walk-in, or an
-- emergency they responded to. Relationships live in "DoctorPatient", filled
-- by triggers (check-in assignment, new visit record) or by the API's system
-- context (walk-in verification, emergency response). A doctor's own context
-- can never insert one directly, so access cannot be self-granted.
-- Check-ins waiting in a doctor's hospital/department queue, and emergencies
-- at their hospital, are visible too (to triage and respond), but not the
-- patient's profile or history until the doctor takes the case.

-- CreateTable
CREATE TABLE "DoctorPatient" (
    "doctorId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoctorPatient_pkey" PRIMARY KEY ("doctorId","patientId")
);

-- CreateIndex
CREATE INDEX "DoctorPatient_patientId_idx" ON "DoctorPatient"("patientId");

-- AddForeignKey
ALTER TABLE "DoctorPatient" ADD CONSTRAINT "DoctorPatient_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorPatient" ADD CONSTRAINT "DoctorPatient_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "PatientProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill existing relationships. The tables use FORCE ROW LEVEL SECURITY,
-- which applies to the owner running this migration too: read as "system".
SELECT set_config('app.role', 'system', false);
INSERT INTO "DoctorPatient" ("doctorId", "patientId", "reason")
  SELECT DISTINCT "doctorId", "patientId", 'session' FROM "IntakeSession" WHERE "doctorId" IS NOT NULL
  ON CONFLICT DO NOTHING;
INSERT INTO "DoctorPatient" ("doctorId", "patientId", "reason")
  SELECT DISTINCT "doctorId", "patientId", 'record' FROM "MedicalRecord"
  ON CONFLICT DO NOTHING;
SELECT set_config('app.role', '', false);

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION app_doctor_id() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.doctor_id', true), '') $$;

-- The doctor checks below are written inline in each policy, not as helper
-- functions: Postgres can't inline a SQL function that contains a subquery,
-- so a helper would run as a separate query for every row a scan touches.

-- Grants the doctor of a new/assigned check-in or a new visit record access to the patient.
CREATE OR REPLACE FUNCTION grant_doctor_patient() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "DoctorPatient" ("doctorId", "patientId", "reason")
    VALUES (NEW."doctorId", NEW."patientId", TG_ARGV[0])
    ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

CREATE TRIGGER intake_session_grants_doctor
  AFTER INSERT OR UPDATE OF "doctorId" ON "IntakeSession"
  FOR EACH ROW WHEN (NEW."doctorId" IS NOT NULL)
  EXECUTE FUNCTION grant_doctor_patient('session');

CREATE TRIGGER medical_record_grants_doctor
  AFTER INSERT ON "MedicalRecord"
  FOR EACH ROW EXECUTE FUNCTION grant_doctor_patient('record');

-- ---------------------------------------------------------------- policies
-- "DoctorPatient": the system context manages it; a doctor reads their own
-- rows, and may insert one only from inside a trigger (pg_trigger_depth > 0),
-- i.e. as a side effect of a change the doctor was already allowed to make.
ALTER TABLE "DoctorPatient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DoctorPatient" FORCE ROW LEVEL SECURITY;
CREATE POLICY system_all ON "DoctorPatient" FOR ALL
  USING (app_role() = 'system') WITH CHECK (app_role() = 'system');
CREATE POLICY doctor_read ON "DoctorPatient" FOR SELECT
  USING (app_role() = 'doctor' AND "doctorId" = app_doctor_id());
CREATE POLICY doctor_grant ON "DoctorPatient" FOR INSERT
  WITH CHECK (app_role() = 'doctor' AND "doctorId" = app_doctor_id() AND pg_trigger_depth() > 0);

-- Replace "staff_all" (system and doctor: everything) with "system_all" plus
-- doctor policies scoped to their patients.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['User', 'PatientProfile', 'IntakeSession', 'MedicalRecord', 'PatientHospital',
                           'SessionQuestion', 'EmergencyAlert', 'PrescriptionDocument'] LOOP
    EXECUTE format('DROP POLICY staff_all ON %I', t);
    EXECUTE format($p$CREATE POLICY system_all ON %I FOR ALL
                      USING (app_role() = 'system') WITH CHECK (app_role() = 'system')$p$, t);
  END LOOP;
END $$;

-- User: a doctor sees only their own account row.
CREATE POLICY doctor_self ON "User" FOR SELECT
  USING (app_role() = 'doctor' AND "id" = app_user_id());

-- IntakeSession: their own check-ins, their patients' check-ins, the
-- unassigned queue they serve, and emergencies at their hospitals.
CREATE POLICY doctor_read ON "IntakeSession" FOR SELECT
  USING (app_role() = 'doctor' AND (
    "doctorId" = app_doctor_id()
    OR EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "IntakeSession"."patientId")
    OR ("doctorId" IS NULL AND "status" IN ('PENDING', 'COMPLETED', 'ESCALATED') AND CASE
      WHEN "hospitalId" IS NOT NULL THEN EXISTS (SELECT 1 FROM "HospitalDoctor" hd WHERE hd."doctorId" = app_doctor_id() AND hd."hospitalId" = "IntakeSession"."hospitalId")
      WHEN "departmentId" IS NOT NULL THEN EXISTS (SELECT 1 FROM "DoctorDepartment" dd WHERE dd."doctorId" = app_doctor_id() AND dd."departmentId" = "IntakeSession"."departmentId")
      ELSE true
    END)
    OR ("status" = 'ESCALATED' AND "hospitalId" IS NOT NULL AND EXISTS (SELECT 1 FROM "HospitalDoctor" hd WHERE hd."doctorId" = app_doctor_id() AND hd."hospitalId" = "IntakeSession"."hospitalId"))
  ));
-- Claiming (doctorId := me) and closing their own check-ins.
CREATE POLICY doctor_update ON "IntakeSession" FOR UPDATE
  USING (app_role() = 'doctor' AND (
    "doctorId" = app_doctor_id()
    OR ("doctorId" IS NULL AND "status" IN ('PENDING', 'COMPLETED', 'ESCALATED') AND CASE
      WHEN "hospitalId" IS NOT NULL THEN EXISTS (SELECT 1 FROM "HospitalDoctor" hd WHERE hd."doctorId" = app_doctor_id() AND hd."hospitalId" = "IntakeSession"."hospitalId")
      WHEN "departmentId" IS NOT NULL THEN EXISTS (SELECT 1 FROM "DoctorDepartment" dd WHERE dd."doctorId" = app_doctor_id() AND dd."departmentId" = "IntakeSession"."departmentId")
      ELSE true
    END)
  ))
  WITH CHECK (app_role() = 'doctor' AND "doctorId" = app_doctor_id());

-- PatientProfile: only their patients. (Patients whose check-in waits in the
-- doctor's queue are shown by the API from the check-in, which this RLS
-- already scopes. Keeping this policy to one indexed lookup matters: every
-- request's session lookup joins PatientProfile, and Postgres plans all of a
-- table's policies whatever the role.)
CREATE POLICY doctor_read ON "PatientProfile" FOR SELECT
  USING (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "PatientProfile"."id"));

-- MedicalRecord: full history of their patients; new visits only as themselves.
CREATE POLICY doctor_read ON "MedicalRecord" FOR SELECT
  USING (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "MedicalRecord"."patientId"));
CREATE POLICY doctor_insert ON "MedicalRecord" FOR INSERT
  WITH CHECK (app_role() = 'doctor' AND "doctorId" = app_doctor_id() AND EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "MedicalRecord"."patientId"));

-- PatientHospital: their patients' hospitals; links only at hospitals they work at.
CREATE POLICY doctor_read ON "PatientHospital" FOR SELECT
  USING (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "PatientHospital"."patientId"));
CREATE POLICY doctor_insert ON "PatientHospital" FOR INSERT
  WITH CHECK (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "PatientHospital"."patientId") AND EXISTS (SELECT 1 FROM "HospitalDoctor" hd WHERE hd."doctorId" = app_doctor_id() AND hd."hospitalId" = "PatientHospital"."hospitalId"));
CREATE POLICY doctor_update ON "PatientHospital" FOR UPDATE
  USING (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "PatientHospital"."patientId"))
  WITH CHECK (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "PatientHospital"."patientId") AND EXISTS (SELECT 1 FROM "HospitalDoctor" hd WHERE hd."doctorId" = app_doctor_id() AND hd."hospitalId" = "PatientHospital"."hospitalId"));

-- Rows that belong to a check-in follow the check-in's visibility.
CREATE POLICY doctor_read ON "SessionQuestion" FOR SELECT
  USING (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId"));
CREATE POLICY doctor_read ON "PrescriptionDocument" FOR SELECT
  USING (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId"));
CREATE POLICY doctor_read ON "EmergencyAlert" FOR SELECT
  USING (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId"));
CREATE POLICY doctor_update ON "EmergencyAlert" FOR UPDATE
  USING (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId"))
  WITH CHECK (app_role() = 'doctor' AND EXISTS (SELECT 1 FROM "IntakeSession" s WHERE s."id" = "sessionId"));
