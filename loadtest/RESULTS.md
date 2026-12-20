# Load test results

Measured on AWS with the load-test stack (`.github/workflows/loadtest.yml`):
the stub AI (no model calls) and k6 on a GitHub-hosted runner in the US. The
database is in **Singapore** in every run: Neon Postgres (0.25–2 CU
autoscaling) for Runs 1–2, a temporary 8-vCPU EC2 instance for Run 3 and RDS
behind RDS Proxy for Run 4. Client-side latency includes the runner's round
trip to the region (about 230 ms to Mumbai, about 200 ms to Singapore,
measured on `/health`). Server-side numbers come from the Lambda `Duration`
metric.

## Run 1: Lambda in Mumbai, database in Singapore (December 2026)

Neon has no Mumbai region and this account's Lambda limit in Singapore was 10,
so the first runs put compute in Mumbai (limit 400) and the database in
Singapore: about 8 database round trips per request, each crossing regions.

**Smoke test:** all checks passed on real AWS: every role's endpoints, the
access rules (patients blocked from the doctor API, a stranger's record is a
404 for a doctor), and WebSocket sign-in.

**Read load, 400 req/s target, 3 min hold** (96,291 requests):

| | Value |
|---|---|
| Lambda duration p50 / p90 / p95 / p99 | 946 ms / 1.30 s / 1.51 s / 2.25 s |
| Client latency median / p95 / p99 | 1.19 s / 1.76 s / 2.65 s |
| Lambda errors | **0** |
| Failed requests | 2.2%: all 2,156 are Lambda **throttles** at the 400 concurrency limit |
| Peak concurrency | 400 (the account limit) |

*Finding:* the code produced no errors. Each request spent about 0.95 s on the
server, mostly waiting on cross-region database round trips, so 400 concurrent
executions cap throughput at about 420 req/s. Compute has to sit next to the
database.

**Realtime, 10,000 WebSockets + 30 emergencies/min, 4 min hold:**

| | Value |
|---|---|
| Sockets connected | 2,728 of 10,000 |
| Rejected by API Gateway (stage throttle) | 21,844 requests |
| WebSocket Lambda throttles / errors | 2,104 / **0** |
| Emergency alert delivery median / p95 | 853 ms / 1.6 s (3,126 deliveries, 105 emergencies) |

*Findings:* the WebSocket stage throttle (50 requests/s, bursts of 100)
rejected most clients, so it's now a parameter (default 500/1,000; 5,000/10,000
on the load-test stack). The rest were Lambda throttles caused by the same slow,
cross-region database calls.

## Run 2: Lambda and database both in Singapore (December 2026)

Same stack and test data, with compute moved next to the database. The
Singapore Lambda limit was raised to 400. The client round trip from the
runner to Singapore is about 190 ms.

**Smoke test:** all checks passed.

**Read load, 400 req/s target, 3 min hold** (96,505 requests):

| | Run 1 (cross-region) | **Run 2 (same region)** |
|---|---|---|
| Lambda duration p50 | 946 ms | **50 ms** (19× faster) |
| Lambda duration p95 / p99 | 1.51 s / 2.25 s | **184 ms / 425 ms** |
| Client latency median / p95 | 1.19 s / 1.76 s | 232 ms / 384 ms (incl. ~190 ms network) |
| Lambda errors | 0 | **0** |
| Throttled requests | 2,156 (2.2%) | **0** |
| Peak concurrency | 400 (limit) | 216 (ramp-up; ≈ 25 in steady state) |

**Read load, 2,000 req/s target (10,000 users, one request every 5 s), 10 min hold**
(1.44 million requests offered):

| | Value |
|---|---|
| Lambda errors | **0** |
| Requests served | ~425/s, flat however much load was offered |
| Failed requests | 76%: all 1,099,073 are Lambda **throttles** at the 400 limit |
| Lambda duration p50 / p90 / p99 | 961 ms / 1.23 s / 1.53 s (vs 50 ms at 400 req/s) |

*Finding:* the ceiling is the **database**, not Lambda. Past about 425 req/s,
each request waits on the database (Neon free plan, 2 CU), so server time rises
about 20× and the 400 Lambda slots fill up. A fast database would let 400 slots
at 50 ms serve about 8,000 req/s. Next: profile the database work per request
(pg_stat_statements), and measure the app tier with more database CPU.

## Optimisation round (December 2026)

Profiled with `pg_stat_statements` and `EXPLAIN` on Neon: execution was cheap
(about 0.2 CPU at 400 req/s), but every statement was **planned** from scratch.
The row-level-security policies make planning expensive: the per-request
session lookup took 0.88 ms to plan and 0.03 ms to run, and a request issued
about 13 statements.

| Change | Lambda duration at 400 req/s (p50 / p95 / p99) | Served under 2,000 req/s offered |
|---|---|---|
| Before | 50 / 184 / 425 ms | ~425/s |
| Fix 1: session lookup as a PL/pgSQL function (cached plan, 1 statement instead of 4) | 28 / 116 / 327 ms | ~675/s |
| Fix 2: Prisma `relationJoins` (patient history: 11 statements → 6) | **19.6 / 61 / 145 ms** | not comparable (see below) |
| Fix 3: hospital-overview counts without per-row RLS, plus indexes | 21 / 64 / 184 ms | ~670/s (all three fixes) |

`pg_stat_statements` also showed the hospital overview's statistics query using
42% of database time from about 2% of requests, because RLS was evaluated on
every counted row. That's Fix 3.

**Incident:** the later 2,000 req/s runs used up the Neon Free plan's monthly
compute for the project. Its compute was suspended (SQLSTATE 53000, "exceeded
the quota"), and because **production used the same project, production went
down** too. The last run's apparent 2,000 req/s with no throttling was the
database rejecting every query instantly, so it isn't a valid measurement.
Production moved to a new Neon project and was re-seeded. Load tests now use a
**separate project** from production, so they can never use up its allowance.

**All three fixes, Neon Free plan (0.25–2 CU autoscaling), December 20:** 400 req/s:
0.01% failed (19 of 96,599, during warm-up), Lambda p50/p95/p99 21/64/184 ms.
2,000 req/s offered: about **670 req/s** served, 62% throttled, no database errors.
The fixes made each request much faster (p50 50 → 21 ms), and Fix 1 raised the
2 CU ceiling from about 425 to about 670 req/s. Fixes 2 and 3 didn't raise it
further: on 2 CU, the remaining per-request database work sets the limit.

*Note:* new Neon projects default to a **fixed 0.25 CU** compute. A first run
on the new load-test project failed with "out of memory" until autoscaling
(0.25–2 CU) was set on the project. Production had the same default and now
autoscales too.

## Run 3: an 8-vCPU database (EC2), all three fixes (December 20)

A temporary `c7g.2xlarge` (8 vCPUs, 16 GB) running `pgvector/pgvector:pg17`,
in Singapore next to Lambda, for one session (it terminated itself afterwards).
Direct connections: unlike Neon, there was **no connection pooler**.

| | Neon Free (2 CU) | **EC2, 8 vCPUs** |
|---|---|---|
| 400 req/s: Lambda p50 / p95 / p99 | 21 / 64 / 184 ms | **14.6 / 57 / 382 ms**, 0 failures |
| Served under 2,000 req/s offered | ~670/s | **~1,000–1,090/s** (steady minutes) |
| Lambda errors | 0 | 0, then 759 in the final 2 minutes |

*Findings:* four times the database CPU raised capacity by about 60%, but not
to 2,000 req/s. Even under load the median server time was 97 ms, so the
database was still the limit. In the final 2 minutes throughput collapsed and
Lambda errored, most likely because, without a pooler, each of up to 400
Lambda instances held its own Postgres connection. Next steps toward 2,000
req/s: cache the session lookup briefly, merge the sign-in check into each
page's transaction, move the hottest reads into PL/pgSQL functions, and always
put a pooler (PgBouncer) in front of a self-hosted database. (Done in
optimisation round 2 and Run 4 below.)

## Optimisation round 2: less work per request (December 20)

Run 3 showed the database's per-request work is the limit, so this round
removes round trips rather than adding hardware. Counted per request with the
API test harness (queries sent to Postgres, one warm-up request first):

| Request (share of the read mix) | Before | After |
|---|---|---|
| Patient history (42.5%) | 7 | **1** |
| Patient check-ins (25.5%) | 5 | **1** |
| Patient `/auth/me` (17%) | 5 | 5 (4 when the session is cached) |
| Doctor queue (13%) | 7 | 6 (session cached) |
| **Weighted average** | **~6.2** | **~2.4** |

- **Fix 4: sign-in folded into the page.** `app_patient_page(token_hash, page)`
  (migration `20261220120000_patient_page_function`) checks the session and
  builds the history or check-in list as JSON in one PL/pgSQL statement, so
  its plans are cached per connection like the session lookup's. The page
  queries still run under the patient's RLS context. Tests compare its output
  field for field with the Prisma implementation it replaces.
- **Fix 5: session cache.** Each instance reuses a session lookup for 10 s
  (`SESSION_CACHE_SECONDS`). It mostly helps staff, who are few and repeat
  requests on warm instances; patients' requests spread over hundreds of
  Lambda instances and rarely hit it, which is why Fix 4 matters more.
  Sign-out, password reset and deactivation clear it on the instance that
  handles them; other instances catch up within 10 s.

Fewer round trips is not the same as less database CPU (BEGIN and COMMIT are
cheap; planning was the expensive part), so the capacity gain was measured
separately: Run 4 below.

## Run 4: RDS + RDS Proxy, all five fixes: 2,000 req/s reached (December 20)

A temporary RDS for PostgreSQL 17 `db.m7g.2xlarge` (8 vCPUs, the same size as
Run 3's EC2) behind **RDS Proxy**, in Singapore, created by
`infra/loadtest-db.yaml`. The API function ran in the VPC to reach the proxy
(the stack was deployed with the SAM CLI from a workstation, because the
deploy role didn't yet have the EC2 permissions for a VPC function; the
workflow seeded the data and ran k6). Everything was deleted afterwards.
k6 ran on a GitHub runner in the US (about 200 ms round trip), as in every run.

| | Run 3: EC2, 3 fixes, no pooler | **Run 4: RDS + Proxy, 5 fixes** |
|---|---|---|
| 400 req/s: Lambda p50 / p95 / p99 | 14.6 / 57 / 382 ms | **6.6–8.2 / 47–54 / 92–143 ms**, 0 failures in 121,799 |
| Served under 2,000 req/s offered | ~1,000–1,090/s | **~1,970–2,000/s** for the whole 10-minute hold |
| 2,000 req/s: Lambda p50 / p95 / p99 (hold) | — | **8.7 / 57 / 198 ms** (average 21.6 ms) |
| Failed requests at 2,000 req/s | collapse, 759 Lambda errors | **0.50%** (7,267 of 1,444,499), all Lambda throttles, 0 errors |
| Database CPU at 2,000 req/s | at its limit | **46%** |
| Database connections (through the proxy) | up to ~400 direct | ~115–130 |

All k6 thresholds passed (failures < 1%, client p95 286 ms and p99 423 ms
including the ~200 ms trip to the US runner).

*Findings:*
- **The database is no longer the limit.** At 2,000 req/s it ran at 46% CPU,
  against Run 3's saturated 8 vCPUs at ~1,050 req/s: Fixes 4 and 5 roughly
  halved the work per request, as estimated.
- **Lambda concurrency is the new limit.** It sat at the account's limit of
  400 throughout the hold, and every failed request was a throttle. With an
  average duration of 21.6 ms, 2,000 req/s needs only about 45 busy
  instances, so most of that concurrency is probably held while responses
  travel to the distant load generator (2,000 req/s × ~0.2 s ≈ 400). A load
  generator in Singapore, or a higher concurrency quota, should remove the
  throttles.
- **The proxy pinned almost every connection to a session**
  (`DatabaseConnectionsCurrentlySessionPinned` ≈ client connections), so it
  didn't share connections between Lambda instances. It still helped: it
  holds connections open across cold starts and caps them, and nothing
  collapsed the way Run 3 did without a pooler. Finding what pins (probably
  the driver's prepared statements or the `set_config` calls) is the next step
  before a test above 2,000 req/s.

**Totals:** server time at 400 req/s went from 946 ms (cross-region) → 50 ms
(same region) → 21 ms (three fixes, Neon Free) → 15 ms (8-vCPU database) →
**7 ms** (five fixes, RDS + Proxy). Capacity went from ~420 → ~425 → ~670 →
~1,050 → **~2,000 req/s**.
