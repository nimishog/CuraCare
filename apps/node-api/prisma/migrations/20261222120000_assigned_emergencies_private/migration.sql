-- An emergency assigned to a doctor is that doctor's alone. Colleagues at the
-- hospital no longer see another doctor's ESCALATED check-in; they still see
-- (and can take) an emergency no doctor is assigned to, through the unassigned
-- queue clause. Hospital admins are unaffected.
DROP POLICY doctor_read ON "IntakeSession";
CREATE POLICY doctor_read ON "IntakeSession" FOR SELECT
  USING (app_role() = 'doctor' AND (
    "doctorId" = app_doctor_id()
    OR EXISTS (SELECT 1 FROM "DoctorPatient" dp WHERE dp."doctorId" = app_doctor_id() AND dp."patientId" = "IntakeSession"."patientId")
    OR ("doctorId" IS NULL AND "status" IN ('PENDING', 'COMPLETED', 'ESCALATED') AND CASE
      WHEN "hospitalId" IS NOT NULL THEN EXISTS (SELECT 1 FROM "HospitalDoctor" hd WHERE hd."doctorId" = app_doctor_id() AND hd."hospitalId" = "IntakeSession"."hospitalId")
      WHEN "departmentId" IS NOT NULL THEN EXISTS (SELECT 1 FROM "DoctorDepartment" dd WHERE dd."doctorId" = app_doctor_id() AND dd."departmentId" = "IntakeSession"."departmentId")
      ELSE true
    END)
  ));
