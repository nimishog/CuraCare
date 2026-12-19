-- Indexes for the hospital overview's counts (visits in the last 30 days,
-- check-ins by status), the costliest query in load tests.

-- CreateIndex
CREATE INDEX "MedicalRecord_hospitalId_createdAt_idx" ON "MedicalRecord"("hospitalId", "createdAt");

-- CreateIndex
CREATE INDEX "IntakeSession_hospitalId_status_idx" ON "IntakeSession"("hospitalId", "status");
