import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import env from './env.js';

const pool = new pg.Pool({
  connectionString: env.databaseUrl,
  max: env.dbPoolMax,
  idleTimeoutMillis: 10_000,
});

// Raw client. Every table holding patient data has FORCE ROW LEVEL SECURITY,
// so queries through this client without a context see no rows. Use one of
// the context-aware clients below instead.
export const basePrisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const setContextSql = (ctx) => basePrisma.$executeRaw`
  SELECT set_config('app.role', ${ctx.role}, true),
         set_config('app.user_id', ${ctx.userId ?? ''}, true),
         set_config('app.patient_id', ${ctx.patientId ?? ''}, true),
         set_config('app.hospital_id', ${ctx.hospitalId ?? ''}, true),
         set_config('app.doctor_id', ${ctx.doctorId ?? ''}, true)`;

/**
 * Returns a Prisma client whose every query runs in a transaction that first
 * sets the RLS context (app.role / app.user_id / app.patient_id / app.hospital_id / app.doctor_id).
 * ctx.role: 'patient' | 'doctor' | 'admin' | 'system'
 */
export function scopedPrisma(ctx) {
  const client = basePrisma.$extends({
    query: {
      async $allOperations({ args, query }) {
        const [, result] = await basePrisma.$transaction([setContextSql(ctx), query(args)]);
        return result;
      },
    },
  });

  /**
   * Interactive transaction under the same context, for multi-step atomic
   * work. Do not await slow external calls (AI) inside it.
   */
  client.tx = (fn, options) =>
    basePrisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT set_config('app.role', ${ctx.role}, true),
               set_config('app.user_id', ${ctx.userId ?? ''}, true),
               set_config('app.patient_id', ${ctx.patientId ?? ''}, true),
               set_config('app.hospital_id', ${ctx.hospitalId ?? ''}, true),
               set_config('app.doctor_id', ${ctx.doctorId ?? ''}, true)`;
      return fn(tx);
    }, options);

  return client;
}

// Context for internal work that legitimately spans patients: auth lookups,
// doctor assignment, emergency escalation, OTP storage, WebSocket registry.
export const systemPrisma = scopedPrisma({ role: 'system' });

// RLS context for an authenticated request user (role names: patient, doctor,
// admin, hospital_admin, system).
export function contextFor(user) {
  return {
    role: user.role.toLowerCase(),
    userId: user.id,
    patientId: user.patientProfileId ?? null,
    hospitalId: user.hospitalId ?? null,
    doctorId: user.doctorProfileId ?? null,
  };
}

// ---------------------------------------------------------------------------
// Row-level security is the patient-isolation guarantee, but Postgres skips it
// entirely for superusers and roles with BYPASSRLS. Such a connection would
// silently expose every patient to every user, so the API refuses to start.

/** Why this database role would bypass RLS, or null if it is safe. */
export function rlsBypassProblem(role) {
  if (!role) return 'Cannot read the database role';
  if (role.rolsuper || role.rolbypassrls) {
    return `The database user "${role.user}" is ${role.rolsuper ? 'a superuser' : 'allowed to bypass row-level security (BYPASSRLS)'}, `
      + 'so patient data would not be isolated. Connect as an unprivileged role: run `npm run db:setup-role` '
      + '(apps/node-api) and use that role in DATABASE_URL.';
  }
  return null;
}

let rlsCheck;
/** Resolves if the connection enforces RLS; rejects otherwise. Checked once per process. */
export function assertRlsEnforced() {
  rlsCheck ??= basePrisma.$queryRaw`
    SELECT current_user AS "user", rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
    .then(([role]) => {
      const problem = rlsBypassProblem(role);
      if (problem) throw new Error(`[RLS] ${problem}`);
    });
  return rlsCheck;
}
