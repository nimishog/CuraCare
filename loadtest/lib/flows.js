// The requests each kind of user makes. Every request is tagged with a stable
// `name` (no IDs in it), so results group by endpoint, not by URL.
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, authHeaders, doctors, hospitalAdmins, meta, patients, randomItem } from './config.js';

function get(path, token, name) {
  const res = http.get(`${BASE_URL}${path}`, { headers: authHeaders(token), tags: { name } });
  check(res, { [`${name} 200`]: (r) => r.status === 200 });
  return res;
}

export function post(path, token, body, name, params = {}) {
  return http.post(`${BASE_URL}${path}`, JSON.stringify(body), { headers: authHeaders(token), tags: { name }, ...params });
}

// Weighted choice: [[weight, fn], ...]
function weighted(options) {
  const total = options.reduce((s, [w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [w, fn] of options) {
    if ((r -= w) < 0) return fn();
  }
  return options[options.length - 1][1]();
}

/** A patient opening the app: overview/history, their check-ins, profile. */
export function patientRead() {
  const p = randomItem(patients);
  return weighted([
    [50, () => get('/api/citizen/history', p.token, 'patient_history')],
    [30, () => get('/api/citizen/sessions', p.token, 'patient_sessions')],
    [20, () => get('/api/auth/me', p.token, 'auth_me')],
  ]);
}

/** A doctor working the review queue and looking up patients. */
export function doctorRead() {
  const d = randomItem(doctors);
  return weighted([
    [40, () => get('/api/provider/sessions', d.token, 'doctor_queue')],
    [20, () => get('/api/provider/sessions?scope=unassigned', d.token, 'doctor_unassigned')],
    // Doctors open and search only their own patients (others are a 404 by design).
    [30, () => get(`/api/provider/patients/${randomItem(d.patients).id}`, d.token, 'doctor_patient')],
    [10, () => get(`/api/provider/patients?q=${encodeURIComponent(randomItem(d.patients).name)}`, d.token, 'doctor_search')],
  ]);
}

/** The hospital panel: aggregates, emergencies, staff. */
export function hospitalRead() {
  const h = randomItem(hospitalAdmins);
  return weighted([
    [50, () => get('/api/hospital/overview', h.token, 'hospital_overview')],
    [30, () => get('/api/hospital/emergencies', h.token, 'hospital_emergencies')],
    [20, () => get('/api/hospital/doctors', h.token, 'hospital_doctors')],
  ]);
}

/** One request from a random user. Mix: mostly patients, as in a real OPD. */
export function mixedRead() {
  return weighted([
    [85, patientRead],
    [13, doctorRead],
    [2, hospitalRead],
  ]);
}

/** Starts a check-in at the load-test hospital; returns { sessionId, question } or null. */
export function startCheckIn(token, language = 'en') {
  const res = post('/api/citizen/sessions', token, { hospitalId: meta.hospitalId, departmentId: meta.departmentId, language }, 'checkin_start');
  const ok = check(res, { 'checkin_start 201': (r) => r.status === 201 });
  if (!ok) return null;
  const body = res.json('data');
  return { sessionId: body.session.id, question: body.currentQuestion };
}
