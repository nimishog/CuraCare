# Load test results

Measured on AWS with the load-test stack (`.github/workflows/loadtest.yml`):
the stub AI (no model calls), k6 on a GitHub-hosted runner in the US, and Neon
Postgres (0.25–2 CU autoscaling) in **Singapore**. Client-side latency includes
the runner's round trip to the region (about 230 ms to Mumbai, measured on
`/health`). Server-side numbers come from the Lambda `Duration` metric.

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

## Run 2: Lambda and database both in Singapore

Pending the Singapore Lambda concurrency increase.
