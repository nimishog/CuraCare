import dotenv from 'dotenv';

// Tests get their configuration from .env.test only (never the developer's .env).
if (process.env.NODE_ENV !== 'test') dotenv.config();

const int = (value, fallback) => {
  const n = parseInt(value ?? '', 10);
  return Number.isNaN(n) ? fallback : n;
};

// Centralizes every environment variable in one place so the rest of the
// codebase never touches process.env directly.
const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  port: int(process.env.PORT, 5000),
  // Number of reverse proxies in front of the app (0 = none). Only set this
  // when actually behind a proxy, otherwise clients can spoof X-Forwarded-For
  // and bypass per-IP rate limits.
  trustProxy: int(process.env.TRUST_PROXY, 0),
  // New doctor accounts need admin approval unless this is true (dev only).
  doctorAutoApprove: process.env.DOCTOR_AUTO_APPROVE === 'true',
  databaseUrl: process.env.DATABASE_URL,
  // Comma-separated list of allowed browser origins.
  frontendUrls: (process.env.FRONTEND_URL || 'http://localhost:5180')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    // .env files store the private key with literal "\n" sequences.
    privateKey: process.env.FIREBASE_PRIVATE_KEY
      ? process.env.FIREBASE_PRIVATE_KEY.trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n')
      : undefined,
    // When set (e.g. "localhost:9099"), the Admin SDK talks to the local
    // Firebase Auth emulator and no service-account credentials are needed.
    authEmulatorHost: process.env.FIREBASE_AUTH_EMULATOR_HOST,
  },

  // Running inside AWS Lambda (set automatically by the runtime)
  isLambda: Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME),
  // Connections per Lambda instance / local process. Keep tiny on Lambda and
  // point DATABASE_URL at Neon's pooled (PgBouncer) endpoint.
  dbPoolMax: int(process.env.DB_POOL_MAX, process.env.AWS_LAMBDA_FUNCTION_NAME ? 1 : 10),

  realtime: {
    // API Gateway WebSocket management endpoint, e.g.
    // https://abc123.execute-api.ap-south-1.amazonaws.com/prod (Lambda only)
    wsApiEndpoint: process.env.WS_API_ENDPOINT,
  },

  scheduler: {
    // EventBridge Scheduler (Lambda only): one-off schedules for escalation
    targetArn: process.env.SCHEDULER_TARGET_ARN,
    roleArn: process.env.SCHEDULER_ROLE_ARN,
    groupName: process.env.SCHEDULER_GROUP || 'default',
  },

  ai: {
    serviceUrl: (process.env.AI_SERVICE_URL || 'http://localhost:8001').replace(/\/+$/, ''),
    timeout: int(process.env.AI_TIMEOUT, 60000),
    // Shared secret sent as X-Internal-API-Key; must match the AI service.
    internalApiKey: process.env.AI_INTERNAL_API_KEY || '',
  },

  otp: {
    expiresInMinutes: int(process.env.OTP_EXPIRES_MINUTES, 5),
    resendCooldownSeconds: int(process.env.OTP_RESEND_COOLDOWN, 60),
    maxAttempts: int(process.env.OTP_MAX_ATTEMPTS, 5),
    // Abuse limits on code requests (stored in Postgres, so they hold across Lambda instances)
    maxPerEmailPerHour: int(process.env.OTP_MAX_PER_EMAIL_HOUR, 5),
    maxPerIpPerHour: int(process.env.OTP_MAX_PER_IP_HOUR, 20),
  },

  email: {
    // Gmail always sends as the authenticated account, so default to it.
    from: process.env.EMAIL_FROM || (process.env.SMTP_USER ? `CuraCare <${process.env.SMTP_USER}>` : 'CuraCare <no-reply@curacare.local>'),
    smtp: {
      host: process.env.SMTP_HOST,
      port: int(process.env.SMTP_PORT, 587),
      secure: process.env.SMTP_SECURE === 'true',
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    emailjs: {
      serviceId: process.env.EMAILJS_SERVICE_ID,
      templateId: process.env.EMAILJS_TEMPLATE_ID,
      publicKey: process.env.EMAILJS_PUBLIC_KEY,
      privateKey: process.env.EMAILJS_PRIVATE_KEY,
    },
  },

  emergency: {
    escalationTimeoutMinutes: int(process.env.EMERGENCY_ESCALATION_MINUTES, 10),
  },
};

const required = [['DATABASE_URL', env.databaseUrl], ['FIREBASE_PROJECT_ID', env.firebase.projectId]];
if (!env.firebase.authEmulatorHost) {
  required.push(
    ['FIREBASE_CLIENT_EMAIL', env.firebase.clientEmail],
    ['FIREBASE_PRIVATE_KEY', env.firebase.privateKey],
  );
}

if (env.isProduction && env.firebase.authEmulatorHost) {
  // The emulator accepts unsigned tokens: running it in production would let
  // anyone impersonate any user.
  console.error('[env] FIREBASE_AUTH_EMULATOR_HOST must not be set in production.');
  process.exit(1);
}
if (env.isProduction && process.env.EMAIL_OUTBOX_FILE) {
  console.error('[env] EMAIL_OUTBOX_FILE is a test-only setting and must not be set in production.');
  process.exit(1);
}
if (env.isProduction && env.doctorAutoApprove) {
  console.error('[env] DOCTOR_AUTO_APPROVE must not be enabled in production.');
  process.exit(1);
}
if (!env.ai.internalApiKey) {
  console.warn('[env] AI_INTERNAL_API_KEY is empty; calls to the AI service are unauthenticated.');
}

const missing = required.filter(([, value]) => !value).map(([name]) => name);
if (missing.length) {
  // eslint-disable-next-line no-console
  console.error(`[env] Missing required variables: ${missing.join(', ')}. Check backend/.env`);
  process.exit(1);
}

export default env;
