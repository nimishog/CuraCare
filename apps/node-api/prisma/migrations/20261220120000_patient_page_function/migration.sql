-- The patient portal's two busiest pages (history and check-ins, about 70% of
-- read traffic in the load tests) as a single statement each, sign-in included.
--
-- Before, a history request made about 7 round trips: the session lookup, then
-- BEGIN, set_config, three queries and COMMIT. Each statement under the RLS
-- policies was also planned from scratch. A PL/pgSQL function is one statement,
-- and its query plans are cached per database connection, which the pooler
-- reuses (as with app_auth_session).
--
-- The function looks the session up through app_auth_session (system context),
-- then switches to the patient's own RLS context for the page queries, so the
-- row-level-security policies still decide what it can read. The caller's
-- context is restored before returning. The page is built only for a valid,
-- unexpired, active patient session; the API repeats every check on the
-- returned session columns (expiry, account state, role) before using it.

-- Prisma's JSON for a DateTime: ISO 8601 in UTC with milliseconds. Columns are
-- timestamp(3) holding UTC, so this is the same string JavaScript would send.
CREATE OR REPLACE FUNCTION app_iso(ts timestamp) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT to_char(ts, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

CREATE OR REPLACE FUNCTION app_patient_page(token_hash text, page text)
RETURNS TABLE (
  "sessionId" text, "expiresAt" timestamp(3),
  "id" text, "loginId" text, "role" text, "email" text, "isActive" boolean, "deletedAt" timestamp(3),
  "doctorProfileId" text, "doctorId" text, "doctorActive" boolean,
  "patientProfileId" text, "patientId" text,
  "hospitalAdminProfileId" text, "hospitalId" text,
  "data" json
)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  a record;
  payload json;
  prev_role text := current_setting('app.role', true);
  prev_user text := current_setting('app.user_id', true);
  prev_patient text := current_setting('app.patient_id', true);
  prev_hospital text := current_setting('app.hospital_id', true);
  prev_doctor text := current_setting('app.doctor_id', true);
BEGIN
  SELECT * INTO a FROM app_auth_session(token_hash);
  IF NOT FOUND THEN RETURN; END IF;

  IF a."role" = 'PATIENT' AND a."patientProfileId" IS NOT NULL AND a."isActive" AND a."deletedAt" IS NULL
     AND a."expiresAt" > (now() AT TIME ZONE 'UTC') THEN
    PERFORM set_config('app.role', 'patient', true),
            set_config('app.user_id', a."id", true),
            set_config('app.patient_id', a."patientProfileId", true),
            set_config('app.hospital_id', '', true),
            set_config('app.doctor_id', '', true);

    IF page = 'history' THEN
      SELECT json_build_object(
        'profile', (
          SELECT json_build_object(
            'patientId', p."patientId", 'fullName', p."fullName", 'email', p."email",
            'dateOfBirth', app_iso(p."dateOfBirth"), 'bloodType', p."bloodType", 'createdAt', app_iso(p."createdAt"))
          FROM "PatientProfile" p WHERE p."id" = a."patientProfileId"),
        'records', coalesce((
          SELECT json_agg(json_build_object(
            'id', r."id", 'visitDate', app_iso(r."visitDate"), 'diagnosis', r."diagnosis",
            'treatment', r."treatment", 'notes', r."notes", 'prescription', r."prescription",
            'doctor', CASE WHEN d."id" IS NULL THEN NULL
                           ELSE json_build_object('fullName', d."fullName", 'specialization', d."specialization") END,
            'hospital', CASE WHEN h."id" IS NULL THEN NULL
                             ELSE json_build_object('name', h."name", 'city', h."city") END)
            ORDER BY r."visitDate" DESC)
          FROM "MedicalRecord" r
          LEFT JOIN "DoctorProfile" d ON d."id" = r."doctorId"
          LEFT JOIN "Hospital" h ON h."id" = r."hospitalId"
          WHERE r."patientId" = a."patientProfileId" AND r."deletedAt" IS NULL), '[]'::json),
        'sessions', coalesce((
          SELECT json_agg(json_build_object(
            'id', s."id", 'status', s."status", 'createdAt', app_iso(s."createdAt"),
            'hospital', CASE WHEN h."id" IS NULL THEN NULL ELSE json_build_object('name', h."name") END,
            'department', CASE WHEN dep."id" IS NULL THEN NULL ELSE json_build_object('name', dep."name") END,
            'doctor', CASE WHEN d."id" IS NULL THEN NULL ELSE json_build_object('fullName', d."fullName") END,
            'chiefComplaint', s."structuredAiData" -> 'chief_complaint',
            'summary', s."structuredAiData" -> 'clinical_summary')
            ORDER BY s."createdAt" DESC)
          FROM (
            SELECT * FROM "IntakeSession"
            WHERE "patientId" = a."patientProfileId" AND "deletedAt" IS NULL
            ORDER BY "createdAt" DESC LIMIT 50
          ) s
          LEFT JOIN "Hospital" h ON h."id" = s."hospitalId"
          LEFT JOIN "Department" dep ON dep."id" = s."departmentId"
          LEFT JOIN "DoctorProfile" d ON d."id" = s."doctorId"), '[]'::json)
      ) INTO payload;

    ELSIF page = 'sessions' THEN
      SELECT json_build_object('sessions', coalesce((
        SELECT json_agg(json_build_object(
          'id', s."id", 'status', s."status", 'createdAt', app_iso(s."createdAt"),
          'hospital', CASE WHEN h."id" IS NULL THEN NULL ELSE json_build_object('name', h."name") END,
          'department', CASE WHEN dep."id" IS NULL THEN NULL ELSE json_build_object('name', dep."name") END,
          'doctor', CASE WHEN d."id" IS NULL THEN NULL ELSE json_build_object('fullName', d."fullName") END)
          ORDER BY s."createdAt" DESC)
        FROM (
          SELECT * FROM "IntakeSession"
          WHERE "patientId" = a."patientProfileId" AND "deletedAt" IS NULL
          ORDER BY "createdAt" DESC LIMIT 20
        ) s
        LEFT JOIN "Hospital" h ON h."id" = s."hospitalId"
        LEFT JOIN "Department" dep ON dep."id" = s."departmentId"
        LEFT JOIN "DoctorProfile" d ON d."id" = s."doctorId"), '[]'::json))
      INTO payload;

    ELSE
      RAISE EXCEPTION 'app_patient_page: unknown page %', page;
    END IF;

    PERFORM set_config('app.role', coalesce(prev_role, ''), true),
            set_config('app.user_id', coalesce(prev_user, ''), true),
            set_config('app.patient_id', coalesce(prev_patient, ''), true),
            set_config('app.hospital_id', coalesce(prev_hospital, ''), true),
            set_config('app.doctor_id', coalesce(prev_doctor, ''), true);
  END IF;

  RETURN QUERY SELECT
    a."sessionId", a."expiresAt", a."id", a."loginId", a."role", a."email", a."isActive", a."deletedAt",
    a."doctorProfileId", a."doctorId", a."doctorActive", a."patientProfileId", a."patientId",
    a."hospitalAdminProfileId", a."hospitalId", payload;
END $$;
