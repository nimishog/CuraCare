# CuraCare

AI-assisted patient intake and lifelong medical records for hospital OPDs.
Patients check in from their phone in their own language, typing or speaking
their answers. Doctors get an
AI-prepared clinical summary and live emergency alerts. Hospitals run their
operations from a hospital panel, and administrators see regional analytics and
decide who gets admin access. Citizens can ask questions about their own records
with a RAG assistant.

## Live demo

| Portal | For | Demo sign-in |
|---|---|---|
| [Patients](https://curacare-citizen.vercel.app) | Check-in (choose a doctor or let CuraCare pick; typed or spoken answers), medical history, records assistant | Sign up with your own email (a 6-digit code is emailed) |
| [Doctors](https://curacare-provider.vercel.app) | Review queue, emergencies, patient records | `demo.doctor@example.com` / `Demo@1234` (review queue with a live emergency) |
| [Hospital panel](https://curacare-hospital.vercel.app) | One hospital's operations, doctors, departments | `demo.hospital@example.com` / `Demo@1234` |
| [Admin](https://curacare-admin.vercel.app) | Regional analytics, facilities, doctor approvals, admin access | `demo.admin@example.com` / `Demo@1234` (read-only: every page, no changes) |

Each staff sign-in page shows its demo account, with a **Use demo account**
button that fills it in. The demo admin is read-only: the API refuses its
changes (`readOnly` on the user, checked on every admin write) and the portal
disables its forms.

This is a demo with synthetic data: please don't enter real health
information, typed or spoken. The demo doctor sees check-ins assigned to them, including yours
if you check in at a demo hospital. The backend runs on AWS Lambda in
Singapore with Neon Postgres, and may take a second to wake up after being idle.

## Screenshots

<p align="center"><img src="docs/screenshots/landing.png" alt="Landing page (dark theme) with the animated check-in preview" width="900"></p>
<p align="center"><img src="docs/screenshots/landing-portals.png" alt="Landing page section linking the patient, doctor, hospital and admin portals" width="900"></p>

| Patient: medical history | Patient: records assistant (RAG) |
|---|---|
| <img src="docs/screenshots/citizen-history.png" alt="Medical history timeline" width="440"> | <img src="docs/screenshots/citizen-assistant.png" alt="Assistant answering from the patient's own records, with cited visits" width="440"> |
| **Patient: check-in in five languages** | **Patient: a spoken answer, transcribed in Hindi** |
| <img src="docs/screenshots/citizen-checkin.png" alt="Check-in form with hospital and language selection" width="440"> | <img src="docs/screenshots/citizen-voice.png" alt="Check-in question in Hindi with the spoken answer transcribed into the answer box to check" width="440"> |
| **Doctor: review queue with a live emergency** | **Doctor: patient record and AI Q&A** |
| <img src="docs/screenshots/provider-queue.png" alt="Provider review queue showing an emergency alert and AI intake summary" width="440"> | <img src="docs/screenshots/provider-patient.png" alt="Patient record with visit logging and AI questions about the patient" width="440"> |
| **Hospital panel: operations overview** | **Forgot password (doctors, hospital and platform admins)** |
| <img src="docs/screenshots/hospital-overview.png" alt="Hospital panel with this hospital's emergencies, queue and doctors" width="440"> | <img src="docs/screenshots/forgot-password.png" alt="Password reset with an emailed code" width="440"> |
| **Admin: regional analytics (aggregates only)** | **Admin: access requests (platform and hospital admins)** |
| <img src="docs/screenshots/admin-analytics.png" alt="Admin analytics with check-ins and emergencies per day" width="440"> | <img src="docs/screenshots/admin-admins.png" alt="Pending requests to become a platform admin and a hospital admin, with approve and reject" width="440"> |
| **Patient: overview** | **Light theme and mobile** |
| <img src="docs/screenshots/citizen-overview.png" alt="Patient overview with stats and recent visits" width="440"> | <img src="docs/screenshots/landing-light.png" alt="Landing page in light theme" width="300"> <img src="docs/screenshots/landing-mobile.png" alt="Landing page on a phone" width="110"> |

<sub>Screenshots use the demo data from `npm run seed:demo`. Regenerate them with `npm run screenshots` (stack running). The two AI screenshots need a working `GEMINI_API_KEY`; without one the script keeps the existing images. The spoken-answer screenshot uses Chromium's fake microphone (a tone), so its transcript is supplied: Gemini's real output for the Hindi test recording.</sub>

## Architecture

```mermaid
flowchart LR
    subgraph users["Users"]
        patient(["Patient"])
        doctor(["Doctor"])
        admin(["Administrator"])
        hadmin(["Hospital admin"])
    end

    subgraph vercel["Vercel (static, CDN)"]
        citizen["citizen-web<br/>check-in (typed or spoken) · history · assistant"]
        provider["provider-web<br/>review queue · patients"]
        adminweb["admin-web<br/>analytics · facilities · admins"]
        hospitalweb["hospital-web<br/>operations · doctors · departments"]
    end


    subgraph aws["AWS (scales to zero)"]
        api["API Lambda<br/>Express · Function URL"]
        wsapi["API Gateway<br/>WebSocket API"]
        wsfn["WebSocket Lambda"]
        sched["EventBridge Scheduler<br/>one-off per emergency"]
        jobs["Jobs Lambda<br/>escalation"]
        ai["AI Lambda<br/>FastAPI · Mangum"]
    end

    subgraph data["Neon (serverless Postgres)"]
        pg[("PostgreSQL<br/>row-level security<br/>pgvector · HNSW")]
    end

    gemini["Gemini<br/>speech to text · structuring · triage<br/>embeddings · RAG"]
    gmail["Gmail SMTP<br/>sign-in codes"]

    patient --> citizen
    doctor --> provider
    admin --> adminweb
    hadmin --> hospitalweb

    vercel -- "HTTPS + session token" --> api
    vercel -. "live alerts (WebSocket)" .- wsapi
    wsapi --> wsfn

    api -- "per-request RLS context" --> pg
    wsfn --> pg
    jobs --> pg
    api -- "internal API key" --> ai
    ai --> gemini
    api --> gmail
    api -- "schedule escalation" --> sched --> jobs
    api & jobs -- "push events" --> wsapi
```

More diagrams (a RAG query under row-level security, the emergency escalation
flow) and the monorepo layout are in [docs/architecture.md](docs/architecture.md).

| Layer | Implementation |
|---|---|
| Identity | Built into the API, with no outside auth provider. Patients sign in with a 6-digit emailed code; doctors, hospital admins and admins use email + password (scrypt hashes, account lockout after 10 wrong passwords), with **forgot password** by emailed code (resetting signs out every session). Each sign-in creates a server-side session: the browser holds a random token, Postgres stores only its SHA-256, and signing out deletes it. The API reads the **role from the database** on every request, never from the client. |
| Roles | `PATIENT` (own records), `DOCTOR` (their own patients, wherever they practise: anyone who checked in with them, whom they've treated, or who visits as a verified walk-in), `HOSPITAL_ADMIN` (one hospital's operations: assigns doctors to and closes its emergencies, approves its doctors, manages its departments; no patient identities), `ADMIN` (platform: aggregate analytics, facilities and hospital admins, doctor approvals, approving other admins; never patient identities). |
| Database isolation | PostgreSQL **row-level security** (`FORCE ROW LEVEL SECURITY`). Each request runs with `app.role` / `app.patient_id` / `app.doctor_id` set, so a patient can only ever read their own rows, and a doctor only their own patients' profiles and records, even if a route has a bug. A doctor's patients are listed in `DoctorPatient`, filled by database triggers (a check-in assigned to them, a visit they record) or by the API (walk-in verified by patient ID + date of birth, emergency response); a doctor's connection cannot add rows to it itself. Hospital admins (`app.hospital_id`) see only their hospital's sessions, alerts and visits, never patient profiles. The admin database role is read-only: admin changes (facilities, approvals) go through API actions that write in the internal `system` context. |
| RAG | Each `MedicalRecord` stores a 768-d Gemini embedding (`pgvector`, HNSW cosine index). Chat embeds the question, runs the vector search **through the caller's RLS context**, and asks Gemini to answer only from the retrieved records, with citations. |
| Realtime | API Gateway WebSocket API on AWS and a `/ws` endpoint locally (same protocol). Connections live in Postgres. |
| Emergency screen | Every answer is screened before any LLM call (`apps/ai-service/app/services/clinical_engine.py`). Each red flag has several phrasings ("chest pain", "pain in my chest", "can't breathe", "passed out"). A mention negated in its own clause ("no chest pain", "denies shortness of breath, fainting or seizures") is ignored, while "not sure if it's chest pain" and "can't stop vomiting blood" still count. When unsure it flags, so a human sees the case; the Gemini turn can also raise an emergency the screen misses. |
| Doctor assignment | At check-in the patient picks a hospital, optionally a department and optionally a doctor (`GET /api/citizen/doctors` lists that hospital's approved doctors, never their workload). Without a choice, the least-busy matching doctor is assigned (fewest open check-ins), falling back to any doctor at the hospital; if none fits, the check-in waits unassigned for a doctor there to claim. Assignment grants the doctor access to the patient's history through `DoctorPatient`. |
| Escalation | When an emergency is raised, a one-off EventBridge Scheduler event fires after 10 minutes. Nothing runs while there are no emergencies, so Neon can scale to zero. No doctor is assigned automatically. Every doctor at the hospital is alerted live and sees it under **Open emergencies at your hospital** on their queue, until either a doctor responds (the first response takes it) or the hospital admin assigns it to one of their doctors. From then on it is that doctor's alone: colleagues no longer see it or can respond. If nobody has taken it after 10 minutes, everyone at the hospital is alerted again and it is marked unanswered; no doctor is picked for them. |
| OTP | Hashed codes in Postgres with per-email and per-IP limits, resend cooldown and attempt lockout. Sent through Gmail SMTP. |
| Spoken answers | On each check-in question the patient can tap **Speak your answer** (up to 90 s; WebM/Opus from Chrome and Android, MP4 from Safari and iPhone). The API sends the recording to Gemini for a word-for-word transcript in the check-in's language and script, and keeps nothing. The text goes into the answer box: the patient checks or corrects it and presses Next, so it then gets the same red-flag screen as a typed answer. Silence never becomes words: the browser doesn't upload a recording whose level never rises above silence, and Gemini answers in a `{speech, text}` JSON shape, where no speech means an empty transcript (with free text it had invented answers for silent clips). |
| AI models | `gemini-3.6-flash` for intake, triage and vision, `gemini-3.5-flash-lite` for speech to text, translation, record Q&A and as the fallback, `gemini-embedding-001` for embeddings (`apps/ai-service/app/core/config.py`, each overridable by env). Gemini is the only AI provider, with one API key. The prescription-reading endpoint exists in the AI service, but no portal uses it yet. Use stable model names: the SDK calls Gemini's `v1` API, where `-latest` aliases such as `gemini-flash-lite-latest` don't exist. |

### Cost: scales to zero

The idle cost is about $0. Vercel Hobby serves the 4 portals. AWS Lambda,
Function URLs, the WebSocket API and EventBridge Scheduler are all pay per
request, with generous free tiers. Neon's free tier suspends compute when idle
(expect a cold start of about 0.5–1s). There is no Redis, NAT gateway, RDS
Proxy or VPC.

## Local development

Prerequisites: Node 20.19+ (22 matches production), Python 3.12+ (3.13 matches production), PostgreSQL 15+ with `pgvector`.

```bash
npm install                                   # all workspaces
cp apps/node-api/.env.example apps/node-api/.env      # set DATABASE_URL / DATABASE_MIGRATION_URL, Gmail SMTP
cp apps/ai-service/.env.example apps/ai-service/.env  # GEMINI_API_KEY
for a in citizen-web provider-web admin-web hospital-web; do cp apps/$a/.env.example apps/$a/.env; done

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

`stack:up` starts the AI service (:8001), the API (:5000 + `/ws`) and the four
portals (:5180–5183). PostgreSQL must already be running. Logs live in `.dev/logs/`.

Demo accounts (`npm run seed:demo`):

| Portal | Login |
|---|---|
| Admin | `demo.admin@example.com` / `Demo@1234` (read-only) |
| Hospital panel | `demo.hospital@example.com` / `Demo@1234` (CuraCare City Hospital) |
| Provider | `demo.doctor@example.com` / `Demo@1234` (queue with an emergency) |
| Citizen | `demo.patient@example.com`: use the email code (printed in `.dev/logs/api.log` until SMTP is set up) |

| Portal | URL |
|---|---|
| Citizen | http://localhost:5180 |
| Provider | http://localhost:5181 |
| Admin | http://localhost:5182 |
| Hospital | http://localhost:5183 |

### Accounts and passwords

- **Patients** have no password: they sign in with a 6-digit code emailed to them.
- **Doctors** register in the provider portal. They need approval from the
  platform admin (Admin → Doctors) or their hospital's admin (Hospital → Doctors).
- **Hospital admins** either ask for access (**Request hospital admin access** on
  the hospital panel's sign-in page: name, email, their hospital and role, with
  the email confirmed by a code) or are added directly by a platform admin
  (Admin → Facilities → *Add a hospital admin*). Requests are reviewed with the
  platform-admin requests under Admin → **Admins**. Either way the account starts
  without a password: the new admin opens the hospital panel and uses
  **Forgot password?** to set their own.
- **Platform admins** ask for access: **Request it** on the admin sign-in page
  takes a name, email and reason, and confirms the email with a code. Every full
  admin is emailed; one approves or rejects it under **Admins**, and the requester
  is emailed the decision. Approval creates the account with no password: the new
  admin sets one with **Forgot password?**. The same page lists all admins and
  lets a full admin **revoke** (signs them out everywhere at once) or restore one;
  nobody can revoke themselves, and the last full admin can't be revoked.
  The first admin, or one created directly, comes from
  `npm run create-admin -- <email> <password>` (run it again for an existing admin
  to set a new password). Read-only admins (the public demo) can see requests but
  not decide them.
- **Ten wrong passwords in a row** lock an account for 15 minutes
  (`LOGIN_MAX_FAILED`, `LOGIN_LOCK_MINUTES`); a password reset unlocks it.
  Sessions end after 14 days without use (`SESSION_TTL_DAYS`). Each API instance
  reuses a session lookup for up to 10 seconds (`SESSION_CACHE_SECONDS`, 0 turns it off),
  so a sign-out takes effect on other instances within that time.
- **Hospital admins control their hospital's emergencies**: assign or reassign an
  open emergency to an active doctor at the hospital (the doctor is alerted live,
  and it leaves every other doctor's list), or close it with the action taken (the patient
  sees that help responded). Their database role stays read-only: these actions
  go through dedicated API endpoints that first confirm the emergency belongs to
  their hospital.
- **Forgot password** (provider, hospital and admin sign-in pages) emails a code.
  The response is identical whether or not the account exists, the code is
  single-use, and a reset signs the account out everywhere.

### OTP email (Gmail)

1. Turn on 2-Step Verification for the Gmail account.
2. Create an **App Password** at https://myaccount.google.com/apppasswords.
3. Set `SMTP_USER` (the Gmail address) and `SMTP_PASS` (the 16-character app password, without the spaces Google shows) in `apps/node-api/.env`.
4. Check it with `npm run test-email -- you@example.com` (in `apps/node-api`).

Without these settings, development codes are printed in the API log, and the
admin **System** page shows `console (dev)`.

## Deployment

### 1. Database: Neon

1. Create a Neon project in the same region as your Lambdas. Neon has no Mumbai region, so production
   runs both in **Singapore** (`aws-ap-southeast-1`): with the database in another region, each request
   pays ~8 cross-region round trips (946 ms vs 50 ms per request in the load tests).
   New Neon projects default to a **fixed 0.25 CU** compute, which runs out of memory under load: set autoscaling,
   e.g. `neon postgres computes update <compute-id> --cu 0.25-2`.
   Use a **separate Neon project for load tests**: they can use up a Free plan project's monthly compute,
   which suspends every branch in it, production included.
2. Run `CREATE EXTENSION vector;` (the migration also does this).
3. Use the **direct** URL (owner role) as `DATABASE_MIGRATION_URL` and run `npx prisma migrate deploy` from `apps/node-api`.
4. Create the app role: `DATABASE_MIGRATION_URL=… APP_DB_PASSWORD=<long random> npm run db:setup-role`
   (the deploy workflow repeats this after every migration).
5. Use the **pooled** URL (`-pooler`) **with the app role**, `postgresql://curacare_app:<APP_DB_PASSWORD>@<pooler host>/neondb?sslmode=require`,
   as `DATABASE_URL` / the Lambda `DatabaseUrl`.

Don't connect the API as the owner role. Postgres skips row-level security for
superusers and roles with `BYPASSRLS`, so the API checks its role at startup
and **refuses to start** if row-level security wouldn't apply.

### 2. Backend: AWS Lambda (SAM)

```bash
npm run build:lambda                       # .aws-build/node-api + .aws-build/ai-service (arm64)
cp infra/samconfig.toml.example infra/samconfig.toml   # fill in secrets (git-ignored)
cd infra && sam deploy
```

The stack outputs `ApiUrl` and `WebSocketUrl`; the portals need both.

### 3. Frontends: Vercel

Create four Vercel projects from this repository. Set **Root Directory** to
`apps/citizen-web`, `apps/provider-web`, `apps/admin-web` and `apps/hospital-web` respectively;
Vercel detects the Turborepo. Set these environment variables in each project:

```
VITE_API_URL=<ApiUrl>          VITE_WS_URL=<WebSocketUrl>
VITE_CITIZEN_URL / VITE_PROVIDER_URL / VITE_ADMIN_URL / VITE_HOSPITAL_URL = the four Vercel URLs
```

Then put the four Vercel URLs in the SAM `FrontendUrls` parameter (CORS) and redeploy.

## Tests

| Suite | What it covers | Command |
|---|---|---|
| API (155 tests) | OTP sign-in and abuse limits, password sign-in and lockout, sessions (expiry, revocation, hashed storage, the short per-instance cache), the one-statement patient pages (checked field for field against the Prisma version), doctor approval, password reset, hospital-admin scoping, **row-level security checked directly in Postgres**, intake → review → records → RAG, emergencies and escalation, admin analytics without PII, the read-only demo admin, admin and hospital-admin access requests (code-verified requests, approval, rejection, revoking), spoken answers (ownership, size and format limits, AI allowance), Lambda handlers including base64 audio uploads | `npm run test:db -w @curacare/node-api` once, then `npm test -w @curacare/node-api` |
| AI service (93 tests) | Schemas, red-flag screen (phrasings, negation, clause scope), transcription (audio types, Gemini's JSON reply, no speech), question limits, error handling, internal-key auth | `npm test -w @curacare/ai-service` |
| Browser (36 tests) | Landing page and its links to all four portals, the other three opening in a new tab (desktop and mobile), requesting admin and hospital admin access, a spoken answer through Chromium's fake microphone, passwordless sign-in, demo-account sign-in (and the read-only admin), provider queue, patient search and walk-in verification, assistant Retry and backoff, admin charts and health, hospital panel, forgot-password screens | `npm run test:e2e` (needs the stack running and `seed:demo`) |
| Live AI (16 tests) | The real Gemini API, including transcribing English (browser WebM) and Hindi speech and silence (costs tokens) | `cd apps/ai-service && .venv/bin/python -m pytest -m live` |

The browser tests and `npm run screenshots` sign in with the demo password `Demo@1234`. If you
changed it locally, set `E2E_DEMO_PASSWORD` (or `E2E_DOCTOR_PASSWORD` / `E2E_ADMIN_PASSWORD`), e.g.
`E2E_DEMO_PASSWORD='…' npm run test:e2e`.

`npm test` at the root runs the API and AI suites. The API tests use their own
`curacare_test` database and a deterministic stub AI
(`apps/node-api/test/support/stubAi.js`), so they are free and repeatable. OTP
codes are captured by a test-only outbox (`NODE_ENV=test` / `EMAIL_OUTBOX_FILE`),
which the API refuses to enable in production. Put local overrides (e.g. your
postgres password) in `apps/node-api/.env.test.local`.

Browser tests need Chromium's system libraries: `npx playwright install --with-deps chromium`.

## Load tests (k6)

`loadtest/` holds k6 scripts for production: a smoke test, the portals' read
traffic (10,000 users each making a request every 5 s = 2,000 req/s, with
steady, spike, stress and soak profiles), 10,000 WebSockets with emergency-alert
delivery time, and the AI check-in path. `npm run loadtest:seed` creates
isolated, removable test accounts and `npm run loadtest:cleanup` deletes them
(both in `apps/node-api`). See [loadtest/README.md](loadtest/README.md).

**Results** ([loadtest/RESULTS.md](loadtest/RESULTS.md)): moving Lambda next to
the database, then profiling with `pg_stat_statements` and cutting per-request
database work (cached plans instead of re-planning under the row-level-security
policies, the busiest patient pages as one statement with the sign-in check
folded in, a short session cache), took the server time at 400 req/s from
**946 ms to 7 ms** (p50) and capacity from about **420 to 2,000 req/s**
(RDS + RDS Proxy, 8 vCPUs at 46% CPU, 0.5% of requests throttled by the
account's Lambda concurrency limit of 400 and no errors).

## Docker

```bash
docker compose up --build              # real AI (needs keys in apps/ai-service/.env)
AI_SERVICE_URL=http://ai-stub:8001 docker compose --profile stub up --build   # no API keys
docker compose down                    # add -v to delete the database
```

This runs Postgres + pgvector, a one-shot `db-init`
(migrations, RLS role, seed and demo data), the AI service, the API and the four
portals (nginx) on the same ports as `stack:up`, so stop that first. The images
are:

| Image | Dockerfile | Size |
|---|---|---|
| API (non-root, no secrets baked in) | `apps/node-api/Dockerfile` (`tools` target: migrations and seeding) | ~530 MB |
| AI service | `apps/ai-service/Dockerfile` | ~300 MB |
| Portal (nginx, SPA routing, security headers) | `docker/web.Dockerfile --build-arg APP=citizen-web` | ~75 MB |

Production uses Lambda (below); the API and AI images also run on any container
platform (ECS, Cloud Run, Fly.io) with a managed Postgres.

## CI/CD (GitHub Actions)

**CI** (`.github/workflows/ci.yml`) runs on every PR, and as the first step of every deploy, with these jobs in
parallel: portal builds, AI tests, API tests against Postgres + pgvector, browser
tests (on failure the Playwright report is uploaded), Lambda bundles + `sam validate --lint`,
and Docker image builds + `docker compose config`. Dependabot keeps npm, pip,
Actions and Docker base images current; the Node and Python images follow the
Lambda runtimes (Node 22, Python 3.13), so it skips their major upgrades.

**Quality and security checks** (free for a public repository):

| Check | Where | Fails the run? |
|---|---|---|
| Test coverage (API: 85% lines / 75% branches / 80% functions; AI service: 60%) | CI | yes |
| Lighthouse on the four portals' production builds (accessibility ≥ 90; performance and best practices reported) | CI | accessibility |
| OWASP ZAP baseline scan of the API (CI) and of the nginx portal image (Security) | CI, Security | no (report) |
| CodeQL static analysis, JavaScript and Python (`security-extended`) | CodeQL | findings in Security → Code scanning |
| Secrets anywhere in git history (gitleaks; reviewed old findings in `.gitleaksignore`) | Security | yes |
| Fixable HIGH/CRITICAL dependency vulnerabilities (Trivy; accepted risks in `.trivyignore`, fixes forced past a pinned version with `overrides` in the root `package.json`, e.g. `mysql2` under Prisma) | Security | yes |
| npm audit, pip-audit, Trivy scans of the three container images | Security | no (report) |

CI and Security also gate every deploy (below). The Security and CodeQL workflows also run weekly, so new advisories are caught for unchanged code.

**Deploy** (`.github/workflows/deploy.yml`) runs on every push to `main`, or by hand
(Actions → Deploy → Run workflow). Each step starts only if the one before it passed:

1. **Tests:** everything in CI and Security, on throwaway databases. If anything
   fails, production isn't touched. (CodeQL reports separately.)
2. **Migrations** on the production database (Neon).
3. **Post-migration tests** (`apps/node-api/checks/database.check.js`): the new API
   code against the migrated production database. They check that every table and
   column the code uses exists, that row-level security is still forced, and that
   the API serves the catalog and refuses visitors. They are read-only and never
   print patient data. If they fail, nothing is deployed.
4. **Backend**, with `sam deploy` using AWS OIDC: short-lived credentials, no AWS keys in GitHub.
   It first checks the secrets: an empty one, or one containing whitespace
   (which `sam deploy` would cut off), stops the deploy with a clear error.
   Spaces in the Gmail App Password are removed, since Google shows it in groups of four.
   Then the **four portals** on Vercel, built with the new API and WebSocket URLs.
5. **Smoke test** of the API and all four portals. If it fails, or a portal doesn't
   deploy, the backend and the portals **go back to the previous version** together.

A rollback doesn't undo migrations, and the old code runs on the new schema
between steps 2 and 4. So keep every migration compatible with the code that is
already live: add columns and tables first, and remove old ones in a later deploy.

To prove the safety nets work, run Deploy by hand with **drill** set to `tests`,
`post-migration tests` or `smoke test`: that step fails on purpose.

The workflow has no `workflow_run` or `pull_request` trigger, because it holds the
production secrets: only code already on `main` may run with them.

One-time setup:

1. Create the deploy role:
   `aws cloudformation deploy --template-file infra/github-oidc.yaml --stack-name curacare-github-oidc --capabilities CAPABILITY_NAMED_IAM --parameter-overrides GitHubOrg=<owner> RepoName=CuraCare`.
   Add `CreateOidcProvider=false` if the account already has the GitHub OIDC provider, and `ImmutableSubjectPrefix=$(gh api repos/<owner>/CuraCare/actions/oidc/customization/sub -q .sub_claim_prefix)` if that returns a prefix (GitHub's immutable subject claims).
   It can only be assumed by workflows in the `production` environment.
2. In GitHub, go to Settings → Environments → **production**. Add required
   reviewers if you want to approve deploys manually, then add:

| Secrets | Variables |
|---|---|
| `DATABASE_URL` (Neon pooled, as `curacare_app`), `DATABASE_MIGRATION_URL` (Neon direct, owner), `APP_DB_PASSWORD` | `AWS_DEPLOY_ROLE_ARN` (output of step 1), `AWS_REGION`, `STACK_NAME` |
| `GEMINI_API_KEY`, `INTERNAL_API_KEY` (random, `openssl rand -hex 32`) | `FRONTEND_URLS` (the 4 portal URLs, comma-separated), `CITIZEN_URL`, `PROVIDER_URL`, `ADMIN_URL`, `HOSPITAL_URL` |
| `SMTP_USER`, `SMTP_PASS` (Gmail App Password; set it with the `gh secret set` prompt or the GitHub website, since `gh` run without a terminal saves an empty value) | |
| `VERCEL_TOKEN` | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_CITIZEN`, `VERCEL_PROJECT_ID_PROVIDER`, `VERCEL_PROJECT_ID_ADMIN`, `VERCEL_PROJECT_ID_HOSPITAL` |
| | Optional: `API_RATE_LIMIT_PER_MINUTE` (default 300; raise only during a load test) |

The Vercel job is skipped until `VERCEL_ORG_ID` is set. If you prefer Vercel's
Git integration instead, leave it unset.

## Security notes

- Never set `DOCTOR_AUTO_APPROVE=true` or `EMAIL_OUTBOX_FILE` in production; the API refuses to start if you do.
- Passwords are hashed with scrypt; session tokens are random 256-bit values, stored only as SHA-256 hashes and only readable by the API's internal (`system`) database context.
- The AI service requires the shared `INTERNAL_API_KEY`, and browsers never call it.
- Spoken answers are never stored: the API passes the recording to the AI service, which sends it to Gemini for the transcript and returns only text. Only the patient portal may use the microphone (`Permissions-Policy: microphone=(self)`); the other portals block it.
- AI-backed requests are capped per user per UTC day (`AI_DAILY_LIMIT_PATIENT` 100, `AI_DAILY_LIMIT_DOCTOR` 300) and for the whole platform (`AI_DAILY_LIMIT_TOTAL`, SAM `AiDailyLimitTotal`, default 5,000). The counters live in Postgres, so they hold across Lambda instances. Also set an AWS Budgets alert.
- In production, new doctors stay inactive until the platform admin or their hospital's admin approves them.
- Admin and hospital-admin access requests need a code sent to the requester's email, and only a full platform admin can approve them. Approved accounts start without a password, so only the email's owner can set one.
- The public demo admin is read-only (`User.readOnly`): the admin API refuses every change from it. Never publish the password of an admin without that flag.
