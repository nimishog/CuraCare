// Smoke test: every main endpoint once per role, plus a WebSocket sign-in.
// Run it after each deploy and before any bigger test.
//
//   k6 run -e BASE_URL=https://<api-url> -e WS_URL=wss://<ws-url> loadtest/smoke.js
import http from 'k6/http';
import ws from 'k6/ws';
import { check, group } from 'k6';
import { BASE_URL, WS_URL, authHeaders, checkSeed, doctors, hospitalAdmins, patients } from './lib/config.js';

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    checks: ['rate==1'],
    http_req_failed: ['rate==0'],
    http_req_duration: ['p(95)<3000'],
  },
};

export function setup() {
  checkSeed();
}

const ok = (res, name, status = 200) => check(res, { [`${name} ${status}`]: (r) => r.status === status });
// `status` is the expected answer, so deliberate 401/403s don't count as failed requests.
const get = (path, token, name, status = 200) =>
  http.get(`${BASE_URL}${path}`, { headers: token ? authHeaders(token) : {}, tags: { name }, responseCallback: http.expectedStatuses(status) });

export default function () {
  const p = patients[0];
  const d = doctors[0];
  const h = hospitalAdmins[0];

  group('public', () => {
    ok(get('/health', null, 'health'), 'health');
    ok(get('/api/catalog/hospitals', null, 'catalog'), 'catalog');
    ok(get('/api/citizen/history', null, 'no_token', 401), 'no token is rejected', 401);
  });

  group('patient', () => {
    ok(get('/api/auth/me', p.token, 'auth_me'), 'patient me');
    ok(get('/api/citizen/history', p.token, 'patient_history'), 'patient history');
    ok(get('/api/citizen/sessions', p.token, 'patient_sessions'), 'patient sessions');
    ok(get('/api/provider/sessions', p.token, 'forbidden', 403), 'patient cannot use the provider API', 403);
  });

  group('doctor', () => {
    ok(get('/api/provider/sessions', d.token, 'doctor_queue'), 'doctor queue');
    ok(get(`/api/provider/patients/${d.patients[0].id}`, d.token, 'doctor_patient'), 'doctor opens their patient');
    if (d.stranger) ok(get(`/api/provider/patients/${d.stranger}`, d.token, 'not_my_patient', 404), 'doctor cannot open a stranger', 404);
  });

  group('hospital admin', () => {
    ok(get('/api/hospital/overview', h.token, 'hospital_overview'), 'hospital overview');
    ok(get('/api/hospital/emergencies', h.token, 'hospital_emergencies'), 'hospital emergencies');
  });

  group('websocket', () => {
    let authed = false;
    const res = ws.connect(WS_URL, {}, (socket) => {
      socket.on('open', () => socket.send(JSON.stringify({ action: 'auth', token: d.token })));
      socket.on('message', (raw) => {
        if (JSON.parse(raw).type === 'auth_ok') {
          authed = true;
          socket.close();
        }
      });
      socket.setTimeout(() => socket.close(), 10000);
    });
    check(res, { 'websocket upgraded': (r) => r && r.status === 101 });
    check(authed, { 'websocket auth_ok': (a) => a });
  });
}
