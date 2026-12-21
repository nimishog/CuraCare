-- Access requests can ask for a hospital's admin role too (role HOSPITAL_ADMIN
-- with the hospital). Existing rows are platform-admin requests.
ALTER TABLE "AdminAccessRequest" ADD COLUMN "hospitalId" TEXT,
ADD COLUMN "role" "Role" NOT NULL DEFAULT 'ADMIN';

ALTER TABLE "AdminAccessRequest" ADD CONSTRAINT "AdminAccessRequest_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only the two admin roles can be requested.
ALTER TABLE "AdminAccessRequest" ADD CONSTRAINT "AdminAccessRequest_role_check"
  CHECK ("role" IN ('ADMIN', 'HOSPITAL_ADMIN'));
