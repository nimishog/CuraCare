// Read load: USERS people each making one request every INTERVAL seconds.
// The default, 10,000 users every 5 s, is 2,000 requests per second.
// Requests come at a fixed rate (an open model), so a slow API can't slow the
// test down and hide the problem: k6 keeps sending, and latency shows it.
//
//   k6 run -e BASE_URL=https://<api-url> loadtest/read-load.js
//   k6 run -e BASE_URL=... -e PROFILE=stress loadtest/read-load.js
//
// PROFILE   steady (default) ramp up, hold, ramp down
//           spike   jump from 10% to 100% in 30 s, as when an OPD opens
//           stress  25% steps up to 150%, to find where it breaks
//           soak    hold for a long time (SOAK, default 1h): leaks, pool exhaustion
// USERS (10000), INTERVAL (5) => target rate = USERS / INTERVAL requests per second
// RAMP (3m), HOLD (10m)       durations for steady
// P95_MS (500), P99_MS (1500) latency limits; MAX_VUS (4000)
import { checkSeed, seconds } from './lib/config.js';
import { mixedRead } from './lib/flows.js';

const USERS = Number(__ENV.USERS || 10000);
const INTERVAL = Number(__ENV.INTERVAL || 5);
const RATE = Math.max(1, Math.round(USERS / INTERVAL));
const PROFILE = __ENV.PROFILE || 'steady';
const RAMP = __ENV.RAMP || '3m';
const HOLD = __ENV.HOLD || '10m';
const P95 = Number(__ENV.P95_MS || 500);
const P99 = Number(__ENV.P99_MS || 1500);

const pct = (f) => Math.max(1, Math.round(RATE * f));
const PROFILES = {
  steady: [
    { target: RATE, duration: RAMP },
    { target: RATE, duration: HOLD },
    { target: 0, duration: '1m' },
  ],
  spike: [
    { target: pct(0.1), duration: '1m' },
    { target: pct(0.1), duration: '2m' },
    { target: RATE, duration: '30s' },
    { target: RATE, duration: '3m' },
    { target: pct(0.1), duration: '30s' },
    { target: pct(0.1), duration: '2m' },
  ],
  stress: [0.25, 0.5, 0.75, 1, 1.25, 1.5].flatMap((f) => [
    { target: pct(f), duration: '1m' },
    { target: pct(f), duration: '2m' },
  ]),
  soak: [
    { target: RATE, duration: '5m' },
    { target: RATE, duration: __ENV.SOAK || '1h' },
    { target: 0, duration: '2m' },
  ],
};
if (!PROFILES[PROFILE]) throw new Error(`Unknown PROFILE "${PROFILE}" (steady, spike, stress, soak)`);
PROFILES[PROFILE].forEach((s) => seconds(s.duration)); // validate durations early

// Per-endpoint latency limits are lenient: they're there so the summary prints
// p95/p99 for each endpoint. The overall limits below decide pass or fail.
const endpoints = [
  'patient_history', 'patient_sessions', 'auth_me',
  'doctor_queue', 'doctor_unassigned', 'doctor_patient', 'doctor_search',
  'hospital_overview', 'hospital_emergencies', 'hospital_doctors',
];

export const options = {
  scenarios: {
    reads: {
      executor: 'ramping-arrival-rate',
      startRate: Math.min(pct(0.05), 50),
      timeUnit: '1s',
      stages: PROFILES[PROFILE],
      // VUs needed ~= rate x response time. 2,000 req/s at 500 ms needs ~1,000.
      preAllocatedVUs: Math.min(Number(__ENV.MAX_VUS || 4000), Math.max(10, Math.round(RATE / 2))),
      maxVUs: Number(__ENV.MAX_VUS || 4000),
      gracefulStop: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: [`p(95)<${P95}`, `p(99)<${P99}`],
    checks: ['rate>0.99'],
    // Iterations k6 could not start because every VU was busy: the load
    // generator, not the API, became the limit. Raise MAX_VUS or use more machines.
    dropped_iterations: [{ threshold: `count<${Math.max(100, RATE)}`, abortOnFail: false }],
    ...Object.fromEntries(endpoints.map((n) => [`http_req_duration{name:${n}}`, ['p(95)<10000']])),
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  discardResponseBodies: true,
};

export function setup() {
  checkSeed();
  console.log(`Profile ${PROFILE}: ${USERS} users x 1 request / ${INTERVAL}s = ${RATE} req/s target`);
}

export default function () {
  mixedRead();
}
