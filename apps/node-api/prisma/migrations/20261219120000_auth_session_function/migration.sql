-- The per-request session lookup as one function call.
--
-- Load tests on Neon showed the lookup spent ~0.9 ms planning and ~0.03 ms
-- executing, on every request, as four statements (BEGIN, set_config, SELECT,
-- COMMIT). A PL/pgSQL function caches its query plan per database connection
-- (and the pooler reuses connections), and is a single statement.
--
-- It switches to the internal 'system' RLS context for this lookup only and
-- restores the caller's context before returning. Anyone calling it must
-- already hold a session token (only its SHA-256 is passed in), so it reveals
-- nothing the API wouldn't.
CREATE OR REPLACE FUNCTION app_auth_session(token_hash text)
RETURNS TABLE (
  "sessionId" text, "expiresAt" timestamp(3),
  "id" text, "loginId" text, "role" text, "email" text, "isActive" boolean, "deletedAt" timestamp(3),
  "doctorProfileId" text, "doctorId" text, "doctorActive" boolean,
  "patientProfileId" text, "patientId" text,
  "hospitalAdminProfileId" text, "hospitalId" text
)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  prev_role text := current_setting('app.role', true);
BEGIN
  PERFORM set_config('app.role', 'system', true);
  RETURN QUERY
    SELECT s."id", s."expiresAt",
           u."id", u."loginId", u."role"::text, u."email", u."isActive", u."deletedAt",
           d."id", d."doctorId", d."isActive",
           p."id", p."patientId",
           h."id", h."hospitalId"
    FROM "AuthSession" s
    JOIN "User" u ON u."id" = s."userId"
    LEFT JOIN "DoctorProfile" d ON d."userId" = u."id"
    LEFT JOIN "PatientProfile" p ON p."userId" = u."id"
    LEFT JOIN "HospitalAdminProfile" h ON h."userId" = u."id"
    WHERE s."tokenHash" = token_hash;
  PERFORM set_config('app.role', coalesce(prev_role, ''), true);
END $$;
