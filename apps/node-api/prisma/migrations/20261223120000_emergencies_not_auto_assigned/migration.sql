-- Emergencies are no longer assigned to a doctor automatically: the hospital
-- admin assigns one, or a doctor takes it by responding. Open alerts that were
-- auto-assigned (never escalated, never assigned by the hospital, which both
-- set "escalatedAt") go back to everyone at the hospital. The check-in keeps
-- its doctor.
UPDATE "EmergencyAlert"
SET "doctorId" = NULL
WHERE NOT "resolved" AND "deletedAt" IS NULL AND "escalatedAt" IS NULL AND "doctorId" IS NOT NULL;
