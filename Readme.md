# CuraCare

AI-assisted patient intake and lifelong medical records for hospital OPDs.
Patients check in from their phone in their own language. Doctors get an
AI-prepared clinical summary and live emergency alerts. Citizens can ask
questions about their own records with a RAG assistant.

## Architecture

```
apps/
  citizen-web/    React + Vite + Tailwind v4: landing page, check-in, medical history timeline, RAG assistant
  provider-web/   Doctor portal: live review queue, emergency alerts, patient search, visit logging, RAG on a patient
  admin-web/      Aggregated regional analytics, facility metrics, doctor approvals, system monitoring
  node-api/       Express + Prisma API (auth / citizen / provider / admin), Lambda handlers
  ai-service/     FastAPI + Gemini: intake structuring, triage, embeddings, grounded answers (Mangum on Lambda)
packages/
  ui/             Shared components (AppShell, PatientCard, DataTable, ChatPanel, RecordTimeline…)
  config/         Tailwind v4 theme tokens (dark default) and the shared Vite config
  sdk/            API client, Firebase auth hooks, realtime (WebSocket) client, reusable by a future React Native app
infra/template.yaml   AWS SAM: Lambda functions, WebSocket API, EventBridge Scheduler
```

| Layer | Implementation |
|---|---|
| Identity | Firebase Auth. Patients use passwordless email codes (custom tokens); doctors and admins use email + password. The API verifies the ID token on every request and reads the **role from the database**, never from the client. |
| Database isolation | PostgreSQL **row-level security** (`FORCE ROW LEVEL SECURITY`). Each request runs with `app.role` / `app.patient_id` set, so a patient can only ever read their own rows, even if a route has a bug. Admins are read-only. |
| RAG | Each `MedicalRecord` stores a 768-d Gemini embedding (`pgvector`, HNSW cosine index). Chat embeds the question, runs the vector search **through the caller's RLS context**, and asks Gemini to answer only from the retrieved records, with citations. |
| Realtime | API Gateway WebSocket API on AWS and a `/ws` endpoint locally (same protocol). Connections live in Postgres. |
| Escalation | When an emergency is raised, a one-off EventBridge Scheduler event fires after 10 minutes. Nothing runs while there are no emergencies, so Neon can scale to zero. |
| OTP | Hashed codes in Postgres with per-email and per-IP limits, resend cooldown and attempt lockout. Sent through Gmail SMTP. |

### Cost: scales to zero

The idle cost is about $0. Vercel Hobby serves the 3 portals. AWS Lambda,
Function URLs, the WebSocket API and EventBridge Scheduler are all pay per
request, with generous free tiers. Neon's free tier suspends compute when idle
(expect a cold start of about 0.5–1s). There is no Redis, NAT gateway, RDS
Proxy or VPC.

## Local development

Prerequisites: Node 20+, Python 3.12+, PostgreSQL 15+ with `pgvector`.

```bash
npm install                                   # all workspaces
cp apps/node-api/.env.example apps/node-api/.env      # set DATABASE_URL / DATABASE_MIGRATION_URL, Gmail SMTP
cp apps/ai-service/.env.example apps/ai-service/.env  # GEMINI_API_KEY, GROQ_API_KEY
for a in citizen-web provider-web admin-web; do cp apps/$a/.env.example apps/$a/.env; done

cd apps/node-api
npx prisma migrate deploy        # schema + RLS policies + pgvector index
npm run db:setup-role            # creates the non-superuser role the API connects as (RLS needs it)
npm run seed                     # demo hospitals and departments
npm run create-admin -- admin@example.com 'StrongPassw0rd'
cd ../ai-service && python3 -m venv --system-site-packages .venv && .venv/bin/pip install -r requirements.txt
cd ../..
npm run seed:demo --workspace @curacare/node-api   # optional: demo accounts + data (see below)

npm run stack:up                 # start everything in the background (~5s)
npm run stack:status             # what's running
npm run stack:logs               # follow all logs (Ctrl+C stops following, not the stack)
npm run stack:down               # stop everything (~1s)
```

`stack:up` starts the Firebase Auth emulator (:9099), the AI service (:8001), the
API (:5000 + `/ws`) and the three portals. PostgreSQL must already be running.
Emulator accounts are saved to `.dev/emulator-data` on `stack:down` and restored
on the next `stack:up`. Logs live in `.dev/logs/`.

Demo accounts (`npm run seed:demo`):

| Portal | Login |
|---|---|
| Admin | `demo.admin@example.com` / `Demo@1234` |
| Provider | `demo.doctor@example.com` / `Demo@1234` (queue with an emergency) |
| Citizen | `demo.patient@example.com`: use the email code (printed in `.dev/logs/api.log` until SMTP is set up) |

| Portal | URL |
|---|---|
| Citizen | http://localhost:5180 |
| Provider | http://localhost:5181 |
| Admin | http://localhost:5182 |

### OTP email (Gmail)

1. Turn on 2-Step Verification for the Gmail account.
2. Create an **App Password** at https://myaccount.google.com/apppasswords.
3. Set `SMTP_USER` (the Gmail address) and `SMTP_PASS` (the 16-character app password) in `apps/node-api/.env`.
4. Check it with `npm run test-email -- you@example.com` (in `apps/node-api`).

Without these settings, development codes are printed in the API log, and the
admin **System** page shows `console (dev)`.

## Deployment

### 1. Database: Neon

1. Create a Neon project in the same region as your Lambdas (e.g. `aws-ap-south-1`).
2. Run `CREATE EXTENSION vector;` (the migration also does this).
3. Use the **direct** URL as `DATABASE_MIGRATION_URL` and run `npx prisma migrate deploy` from `apps/node-api`.
4. Use the **pooled** URL (`-pooler`) as the Lambda `DatabaseUrl`.

The app can connect as the Neon owner role, because `FORCE ROW LEVEL SECURITY`
applies to it as well.

### 2. Backend: AWS Lambda (SAM)

```bash
npm run build:lambda                       # .aws-build/node-api + .aws-build/ai-service (arm64)
cp infra/samconfig.toml.example infra/samconfig.toml   # fill in secrets (git-ignored)
cd infra && sam deploy
```

The stack outputs `ApiUrl` and `WebSocketUrl`; the portals need both.
Production needs a real Firebase project: create a service account (Project
settings → Service accounts) and enable the Email/Password provider.

### 3. Frontends: Vercel

Create three Vercel projects from this repository. Set **Root Directory** to
`apps/citizen-web`, `apps/provider-web` and `apps/admin-web` respectively;
Vercel detects the Turborepo. Set these environment variables in each project:

```
VITE_API_URL=<ApiUrl>          VITE_WS_URL=<WebSocketUrl>
VITE_FIREBASE_API_KEY=…  VITE_FIREBASE_AUTH_DOMAIN=…  VITE_FIREBASE_PROJECT_ID=…  VITE_FIREBASE_APP_ID=…
VITE_CITIZEN_URL / VITE_PROVIDER_URL / VITE_ADMIN_URL = the three Vercel URLs
```

Do not set `VITE_FIREBASE_AUTH_EMULATOR_URL` in production. Then put the three
Vercel URLs in the SAM `FrontendUrls` parameter (CORS) and redeploy.

## Tests

```bash
cd apps/ai-service && .venv/bin/python -m pytest -m "not live"   # offline
cd apps/ai-service && .venv/bin/python -m pytest -m live         # real Gemini/Groq (costs tokens)
```

## Security notes

- Never set `FIREBASE_AUTH_EMULATOR_HOST` or `DOCTOR_AUTO_APPROVE=true` in production; the API refuses to start if you do.
- The AI service requires the shared `INTERNAL_API_KEY`, and browsers never call it.
- In production, new doctors stay inactive until an admin approves them in the admin portal.
