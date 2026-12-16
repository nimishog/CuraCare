// Realtime: CONNECTIONS open WebSockets (patients and doctors on the portals)
// held for HOLD, while patients raise EMERGENCIES_PER_MIN emergencies at the
// load-test hospital. Measures sign-in time on the socket and how long an
// emergency alert takes to reach the hospital's doctors.
//
//   k6 run -e BASE_URL=https://<api-url> -e WS_URL=wss://<ws-url> loadtest/realtime.js
//
// CONNECTIONS (10000)        sockets to open (one per VU)
// CONNECT_RATE (200)         new sockets per second (API Gateway's default
//                            quota is 500 new connections/s per account and region)
// HOLD (5m)                  how long all sockets stay open together
// EMERGENCIES_PER_MIN (30)   0 turns emergencies off. English answers with
//                            emergency keywords need no Gemini call: no AI cost.
//
// alert_delivery_ms compares the server's alert timestamp with this machine's
// clock: run k6 on an NTP-synced machine (any cloud VM) for meaningful numbers.
import ws from 'k6/ws';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { BASE_URL, WS_URL, authHeaders, checkSeed, doctors, patients, seconds } from './lib/config.js';
import { startCheckIn } from './lib/flows.js';

const CONNECTIONS = Number(__ENV.CONNECTIONS || 10000);
const CONNECT_RATE = Number(__ENV.CONNECT_RATE || 200);
const HOLD = __ENV.HOLD || '5m';
const EMERGENCIES_PER_MIN = Number(__ENV.EMERGENCIES_PER_MIN ?? 30);

const rampSeconds = Math.ceil(CONNECTIONS / CONNECT_RATE);
const holdSeconds = seconds(HOLD);
// Doctors' sockets are the ones that receive emergency alerts.
const DOCTOR_SOCKETS = Math.min(doctors.length, CONNECTIONS);

const authTime = new Trend('ws_auth_ms', true);
const authFailed = new Rate('ws_auth_failed');
const alertDelivery = new Trend('alert_delivery_ms', true);
const alertsReceived = new Counter('alerts_received');
const emergenciesRaised = new Counter('emergencies_raised');

const scenarios = {
  sockets: {
    executor: 'per-vu-iterations',
    vus: CONNECTIONS,
    iterations: 1,
    maxDuration: `${rampSeconds + holdSeconds + 120}s`,
    exec: 'holdSocket',
  },
};
if (EMERGENCIES_PER_MIN > 0) {
  scenarios.emergencies = {
    executor: 'constant-arrival-rate',
    rate: EMERGENCIES_PER_MIN,
    timeUnit: '1m',
    startTime: `${rampSeconds + 10}s`, // once every socket is open
    duration: `${Math.max(30, holdSeconds - 30)}s`,
    preAllocatedVUs: 5,
    maxVUs: 50,
    exec: 'raiseEmergency',
  };
}

export const options = {
  scenarios,
  thresholds: {
    ws_auth_failed: ['rate<0.01'],
    ws_auth_ms: ['p(95)<1000'],
    ws_connecting: ['p(95)<2000'],
    ...(EMERGENCIES_PER_MIN > 0 && { alert_delivery_ms: ['p(95)<3000'], 'checks{scenario:emergencies}': ['rate>0.99'] }),
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  checkSeed();
  console.log(`${CONNECTIONS} sockets (${DOCTOR_SOCKETS} doctors) over ${rampSeconds}s, held ${HOLD}; ${EMERGENCIES_PER_MIN} emergencies/min`);
}

export function holdSocket() {
  const vu = __VU - 1; // 0-based, unique per socket
  // Spread connection attempts evenly over the ramp.
  sleep(vu / CONNECT_RATE);
  const isDoctor = vu < DOCTOR_SOCKETS;
  const token = isDoctor ? doctors[vu].token : patients[vu % patients.length].token;
  const closeAt = (rampSeconds + holdSeconds) * 1000;
  const testStart = Date.now() - (vu / CONNECT_RATE) * 1000;

  let sentAt = 0;
  let authed = false;
  const res = ws.connect(WS_URL, { tags: { role: isDoctor ? 'doctor' : 'patient' } }, (socket) => {
    socket.on('open', () => {
      sentAt = Date.now();
      socket.send(JSON.stringify({ action: 'auth', token }));
    });
    socket.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'auth_ok') {
        authed = true;
        authTime.add(Date.now() - sentAt);
      } else if (msg.type === 'error' && !authed) {
        socket.close();
      } else if (msg.type === 'event' && msg.event === 'emergency_alert' && msg.data?.timestamp) {
        alertsReceived.add(1);
        alertDelivery.add(Date.now() - Date.parse(msg.data.timestamp));
      }
    });
    // Keep the socket alive (API Gateway closes idle sockets after 10 min).
    socket.setInterval(() => socket.send('{"action":"ping"}'), 60000);
    socket.setTimeout(() => socket.close(), Math.max(1000, closeAt - (Date.now() - testStart)));
  });
  check(res, { 'socket upgraded (101)': (r) => r && r.status === 101 });
  authFailed.add(!authed);
}

const EMERGENCY_ANSWER = 'I have severe chest pain and shortness of breath since an hour';

export function raiseEmergency() {
  // Patients from the end of the list, away from the ones holding sockets first.
  const p = patients[patients.length - 1 - Math.floor(Math.random() * Math.min(1000, patients.length))];
  const started = startCheckIn(p.token, 'en');
  if (!started) return;
  const res = http.post(
    `${BASE_URL}/api/citizen/sessions/${started.sessionId}/answer`,
    JSON.stringify({ answer: EMERGENCY_ANSWER, questionNumber: started.question?.questionNumber ?? 1 }),
    { headers: authHeaders(p.token), tags: { name: 'emergency_answer' } },
  );
  const raised = check(res, { 'emergency raised': (r) => r.status === 200 && r.json('data.emergency') === true });
  if (raised) emergenciesRaised.add(1);
}
