# Load tests (k6)

[k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) scripts for CuraCare. They are written for the production stack (Lambda, API Gateway WebSockets, Neon) and also run against a local API.

| Script | What it measures | Default load | AI cost |
|---|---|---|---|
| `smoke.js` | Every main endpoint once per role, plus WebSocket sign-in. Run after each deploy. | 1 user | none |
| `read-load.js` | Patients, doctors and hospital admins using the portals | 10,000 users, one request every 5 s each = **2,000 req/s** | none |
| `realtime.js` | Open WebSockets, sign-in time on the socket, **emergency alert delivery time** to doctors | 10,000 sockets, 30 emergencies/min | none (the red-flag screen catches the test phrases before any AI call) |
| `checkin.js` | The full AI check-in (start, answer the AI's questions) with typed answers; spoken answers (`/transcribe`) aren't load-tested | 30 check-ins/min for 5 min | **yes**: about 120 Gemini calls/min |

## On AWS: the load-test stack (recommended)

`.github/workflows/loadtest.yml` (Actions → **Load test stack** → Run workflow) runs the tests on a **separate copy** of the backend, so production and real patients are never touched:

- **Database:** a Neon branch `loadtest`, a copy-on-write copy of your database. It's free on Neon's free plan (up to 10 branches).
- **Backend:** a SAM stack `curacare-loadtest` (`Stage=loadtest`) with its own Lambdas, WebSocket API and escalation schedules. It uses **`UseStubAi=true`**, so the stub AI replaces Gemini: no AI cost, and the results measure CuraCare rather than Google's rate limits. Rate limits are raised **on this stack only**.
- **Load generator:** k6 runs on the GitHub runner, which is free for a public repository (4 vCPUs, 16 GB of RAM). The token file is created on the runner and deleted afterwards. Only aggregate results are published, because artifacts of a public repository can be downloaded by anyone.

### One-time setup

> **Use a separate Neon project for load tests**, never the production project.
> Load tests can use up a Free plan project's monthly compute, which suspends
> every branch in that project, production included (this happened once).


1. **Production deploy prerequisites.** Do the AWS deploy role and the `production` environment as in the main README (`AWS_DEPLOY_ROLE_ARN`, `AWS_REGION`).
2. **In the `production` environment:**
   - secret `NEON_API_KEY` (Neon → Account settings → API keys);
   - secret `APP_DB_PASSWORD` (`openssl rand -hex 24`), the same one production uses;
   - variable `NEON_PROJECT_ID` (Neon → Project settings);
   - optionally `NEON_DATABASE` (default `neondb`) and `NEON_OWNER_ROLE` (default `neondb_owner`).
3. **AWS Service Quotas → Lambda → Concurrent executions.** New accounts can start at 10. Ask for at least 1,000 for the 2,000 req/s test; the request is free but can take a day. With 400, Run 4 reached 2,000 req/s but 0.5% of requests were throttled: from a runner in the US, each request holds an instance for most of the ~200 ms round trip.
4. **AWS Budgets.** Create a $10 monthly budget with an email alert. The first two budgets are free.

### Run

| Step | Inputs | What it does |
|---|---|---|
| 1 | action **deploy** | Neon branch + migrations + app role + `sam deploy` (~5 min). Prints the API and WebSocket URLs. |
| 2 | action **test**, script **smoke.js** | Seeds 10,000 patients and 50 doctors, runs the smoke test, removes them. |
| 3 | **test**, **read-load.js**, options `-e USERS=2000 -e HOLD=3m` | A small run first (400 req/s). |
| 4 | **test**, **read-load.js** | The headline test: 10,000 users × 1 request / 5 s = 2,000 req/s, 10 min hold. |
| 5 | **test**, **read-load.js**, `-e PROFILE=spike` | 10% → 100% in 30 s: cold starts and Neon waking from zero. |
| 6 | **test**, **read-load.js**, `-e PROFILE=stress` | 25% steps to 150%: where does it break, and what breaks first? |
| 7 | **test**, **realtime.js** | 10,000 WebSockets + emergencies: socket sign-in time and alert delivery. |
| 8 | **test**, **checkin.js**, `-e CHECKINS_PER_MIN=600` | The full check-in path (against the stub AI). |
| — | any **test**, with **database: external** | Runs against an external Postgres (secret `LOADTEST_EXTERNAL_DB_URL`, owner role) instead of a Neon branch, e.g. a temporary larger database. Deploy with `database: external` first. Put a pooler (PgBouncer) in front of it: Lambda opens one connection per instance. |
| — | **database: external** with RDS Proxy | See "RDS with RDS Proxy" below. |
| 9 | action **destroy** | Deletes the stack, its log groups and the Neon branch. |

### RDS with RDS Proxy

`infra/loadtest-db.yaml` creates a temporary RDS for PostgreSQL instance (8 vCPUs by
default, about $0.94/hour in Singapore) behind RDS Proxy (about $0.18/hour). RDS Proxy is
reachable only inside its VPC, so the API function joins that VPC for the test.

1. If the account has never used RDS, create its service-linked role first (the proxy needs it):
   `aws iam create-service-linked-role --aws-service-name rds.amazonaws.com`.
   Then `aws cloudformation create-stack --stack-name curacare-loadtest-rds --template-body file://infra/loadtest-db.yaml --capabilities CAPABILITY_IAM --parameters …`
   with the default VPC, its subnets, a random `MasterPassword` and `AppDbPassword` = the
   `APP_DB_PASSWORD` secret (the proxy signs in as `curacare_app`). About 15–20 minutes.
2. In the `production` environment set the secret `LOADTEST_EXTERNAL_DB_URL` =
   `postgresql://curacare_owner:<MasterPassword>@<DbHost>:5432/curacare?sslmode=disable`, and the
   variables `LOADTEST_POOLER_HOST` = `ProxyHost`, `LOADTEST_VPC_SUBNETS` = `SubnetIds`,
   `LOADTEST_VPC_SG` = `LambdaSecurityGroupId` (the stack's outputs).
3. Run **deploy** and then **test** with **database: external**. The runner migrates and seeds
   the instance directly; Lambda connects through the proxy over TLS. Without a NAT gateway the
   API function has no internet access in the VPC, so only `read-load.js` and `smoke.js` apply.
   The deploy role needs `ec2:DescribeSubnets`, `ec2:DescribeSecurityGroups` and
   `ec2:DescribeVpcs` to put a function in a VPC. They are in `infra/github-oidc.yaml`;
   redeploy that stack (`aws cloudformation deploy --stack-name curacare-github-oidc
   --template-file infra/github-oidc.yaml --capabilities CAPABILITY_NAMED_IAM`, region
   `ap-south-1`) if your role predates them. Otherwise, deploy the stack with the SAM CLI
   yourself, as Run 4 did (`infra/template.yaml` with the same `VpcConfig` the workflow adds).
4. Afterwards: **destroy**, delete the `curacare-loadtest-rds` stack (the API function's network
   interfaces can take about 20 minutes to be released, holding up the security groups), and
   remove the secret and variables.

Each run puts a results table on the run page and keeps `summary.json` as an artifact for 30 days. While the stack exists and nobody is testing it, it costs nothing: everything scales to zero.

**Reading latency from a GitHub runner.** GitHub's runners are in the US, so every request includes a round trip of about 200 ms to Singapore (`ap-southeast-1`). For **server-side** latency, use the Lambda *Duration* metric in CloudWatch, which has p50/p95/p99 statistics; that's the number to put on a resume. For clean client-side numbers, run the same k6 commands from a small EC2 instance in the same region instead ("Manual runs" below). A `c7i.xlarge` costs about $0.18/hour on demand and less as a Spot instance.

**Approximate cost of the whole series** (steps 2–8, about 3 million requests):
- Lambda and API Gateway: a few dollars at most, much of it within the free tier;
- CloudWatch logs: cents;
- Neon: free-plan compute hours (the branch's compute may hit the plan's maximum size, which is itself a finding);
- the GitHub runner: free.

## Manual runs (any API, including production)

### 1. Seed test accounts

The tests use their own data, which is kept apart from real patients:

- a hospital and department named **"Load Test (k6) - do not use"**;
- 10,000 patients with medical history, 50 doctors with review queues and one hospital admin;
- login IDs that start with `LT_`, and emails at `loadtest.invalid`, a reserved domain that can never receive mail.

Seeding signs these accounts in directly and writes their session tokens to `loadtest/.data/users.json`. That file is git-ignored and readable only by you. The sessions expire after 12 hours.

```bash
# Point DATABASE_URL at the target database (Neon pooled URL for production)
cd apps/node-api
DATABASE_URL='postgresql://…-pooler…/neondb?sslmode=require' npm run loadtest:seed -- --yes
#   options: --patients 10000 --doctors 50 --hours 12
```

**Treat the token file like a password.** It signs in as real, active accounts. A load-test doctor can see only load-test patients (doctors see only their own patients, enforced in Postgres), but run the cleanup as soon as the test ends anyway.

While the test data exists, the load-test hospital shows up in the public hospital list, so seed shortly before testing and clean up right after.

### 2. Prepare production

1. **Raise the per-IP rate limit.** The API allows 300 requests per minute per client IP, counted separately in each Lambda instance, and the test sends thousands per second from a few IPs. Set the GitHub variable `API_RATE_LIMIT_PER_MINUTE` (for example `1000000`) and redeploy, or pass `ApiRateLimitPerMinute=1000000` to `sam deploy`. **Set it back to 300 afterwards.**
2. **Check the AWS Lambda concurrency quota.** Open Service Quotas → AWS Lambda → *Concurrent executions*. New accounts can start far below 1,000. Concurrency needed ≈ requests per second × response time in seconds, for example 2,000 × 0.15 s ≈ 300.
3. **Check Neon.** The free tier's small compute will probably be the first limit. To measure the application rather than the plan, raise the compute size or the autoscaling maximum for the duration of the test.
4. **The load generator.** 2,000 req/s and 10,000 sockets need a machine with at least 4 vCPUs and 8 GB of RAM in the same region as the API, for example an EC2 `c7i.xlarge` in `ap-southeast-1`. A laptop on home internet mostly measures the laptop. k6 reports `dropped_iterations` when it can't keep up. Alternatively, run on k6 Cloud with `k6 cloud run`.

Load-testing your own AWS resources needs no permission from AWS. Simulated DDoS attacks are a different matter and are not what these tests do.

### 3. Run

```bash
API=https://<ApiUrl from the stack outputs>     # no trailing slash
WS=wss://<WebSocketUrl from the stack outputs>

k6 run -e BASE_URL=$API -e WS_URL=$WS loadtest/smoke.js

# The headline test: 10k users, one request every 5 s (2,000 req/s), 10 min hold
k6 run -e BASE_URL=$API loadtest/read-load.js --summary-export loadtest/results/read.json

# Where does it break? 25% steps up to 150% of the target
k6 run -e BASE_URL=$API -e PROFILE=stress loadtest/read-load.js

# OPD opening: 10% -> 100% in 30 s (also shows Lambda cold starts and Neon waking up)
k6 run -e BASE_URL=$API -e PROFILE=spike loadtest/read-load.js

# 10k sockets + emergencies; run k6 on an NTP-synced machine for alert timing
k6 run -e BASE_URL=$API -e WS_URL=$WS loadtest/realtime.js

# AI check-in path (costs Gemini tokens): keep the rate modest
k6 run -e BASE_URL=$API -e CHECKINS_PER_MIN=30 -e DURATION=5m loadtest/checkin.js
```

Every setting is an environment variable (`-e NAME=value`), and each script lists its settings at the top. The common ones are:

- `read-load.js`: `USERS`, `INTERVAL`, `PROFILE` (`steady`, `spike`, `stress`, `soak`), `RAMP`, `HOLD`, `P95_MS`, `P99_MS`, `MAX_VUS`.
- `realtime.js`: `CONNECTIONS`, `CONNECT_RATE`, `HOLD`, `EMERGENCIES_PER_MIN`.

To stream results to Grafana, use `--out experimental-prometheus-rw` or k6 Cloud.

### 4. Clean up

```bash
cd apps/node-api
DATABASE_URL='…' npm run loadtest:cleanup -- --yes   # deletes all LT_ users, their data, the test hospital and the token file
```

Then set `API_RATE_LIMIT_PER_MINUTE` back to 300 and redeploy, and undo any change to the Neon compute size.

Escalation schedules created for test emergencies fire 10 minutes later. Their alerts are gone by then, so they do nothing.

## Reading the results

| Metric | Meaning | Pass mark |
|---|---|---|
| `http_req_duration` p95 / p99 | Server response time, as the client sees it | < 500 ms / < 1,500 ms |
| `http_req_duration{name:…}` | The same for each endpoint, for example `patient_history` or `hospital_overview` | reported only |
| `http_req_failed` | Errors (5xx, timeouts) and 429 rate-limit responses | < 1% |
| `dropped_iterations` | Requests k6 couldn't start: the load generator was the limit, not the API | ~0 |
| `ws_auth_ms` | Time from sending the socket's sign-in message to `auth_ok` | p95 < 1 s |
| `alert_delivery_ms` | Time from the alert being created to it arriving on a doctor's socket | p95 < 3 s |
| `checkin_answer_ms` | One check-in answer, including the AI call | p95 < 8 s |

## Known limits

**Local results (December 2026).** Setup: one local API process with a database pool of 10, the stub AI, and k6 on the same 8-core laptop, using `read-load.js` with `RAMP=15s HOLD=45s`. Each cell shows errors / p95:

| Target rate | Before | One transaction per page | Plus a one-query session lookup |
|---|---|---|---|
| 200 req/s | 0% / 22 ms | 0% / 16 ms | 0% / 12 ms |
| 300 req/s | 0% / 2.9 s | 0% / 31 ms | 0% / 13 ms |
| 400 req/s | 42% / 4.0 s | 10% / 4.0 s | **0% / 18 ms** |
| 600 req/s | 73% / 4.0 s | 61% / 4.0 s | 20% (as 503 "busy") |

*Before:* every query ran in its own transaction to set the row-level-security context. A page made 3–5 of them, each holding its own pooled connection. On top of that, the session lookup sent 8 statements on every request. Requests queued for a connection and failed after Prisma's 2-second wait (P2028, a 500).

*Fixes:*
- Patient history, the doctor's queue and the hospital overview each run their queries in one transaction (`req.db.tx`).
- The session lookup is a single joined query (8 statements down to 4; later a single PL/pgSQL function call, see [RESULTS.md](RESULTS.md)).
- Pool exhaustion now returns **503 with `Retry-After`** instead of 500.

*After these fixes:* one process tops out at about 400–450 req/s, limited by CPU in the single Node process rather than by database connections. About half the busy CPU goes to Prisma's query engine. On Lambda each instance handles one request at a time and AWS adds instances, so the remaining production limits are Lambda concurrency and Neon's compute.

*Doctor-scoped row-level security (added later):* doctors' rules check `DoctorPatient` with inline `EXISTS` subqueries. Helper SQL functions would have run as a separate query for each row a scan touches, which took doctor search from 49 ms to 164 ms. Inline, search takes 15 ms. Keeping `PatientProfile`'s rule to one indexed lookup matters too: every request's session lookup joins that table, and Postgres plans every rule on it whatever the role (planning 0.87 ms with a nested check-in rule, 0.30 ms without). Steady runs afterwards: 400 req/s with no errors and a p95 of 22 ms; 500 req/s with no errors. Runs on this WSL laptop vary a lot (one 300 req/s run stalled for seconds), so compare medians of several runs.

**Analytics.** Load-test patients and check-ins are counted in the admin analytics until the cleanup runs.
