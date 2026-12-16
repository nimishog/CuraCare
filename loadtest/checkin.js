// Check-in: patients going through the full AI intake (start, then answer the
// AI's questions until it's complete). This is the write path and the only
// test that calls Gemini: in production every answer costs AI tokens, so the
// default rate is low. Against the stub AI (local or `docker compose --profile
// stub`) it is free and measures only CuraCare.
//
//   k6 run -e BASE_URL=https://<api-url> loadtest/checkin.js
//
// CHECKINS_PER_MIN (30)   new check-ins started per minute
// DURATION (5m)
// MAX_ANSWERS (5)         answers per check-in at most (the AI usually finishes sooner)
// THINK (3)               seconds a patient takes to answer each question
// LANGUAGES (en)          comma-separated, e.g. en,hi,ta (non-English adds a translation call)
// ANSWER_P95_MS (8000)    limit for one AI-backed answer
//
// ~30 check-ins/min x ~4 answers = ~120 Gemini calls/min.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { BASE_URL, authHeaders, checkSeed, patients, randomItem } from './lib/config.js';
import { startCheckIn } from './lib/flows.js';

const PER_MIN = Number(__ENV.CHECKINS_PER_MIN || 30);
const DURATION = __ENV.DURATION || '5m';
const MAX_ANSWERS = Number(__ENV.MAX_ANSWERS || 5);
const THINK = Number(__ENV.THINK ?? 3);
const LANGUAGES = (__ENV.LANGUAGES || 'en').split(',').map((s) => s.trim()).filter(Boolean);

const answerTime = new Trend('checkin_answer_ms', true);
const checkinTime = new Trend('checkin_total_ms', true);
const completed = new Counter('checkins_completed');
const emergencies = new Counter('checkins_emergency');

export const options = {
  scenarios: {
    checkins: {
      executor: 'constant-arrival-rate',
      rate: PER_MIN,
      timeUnit: '1m',
      duration: DURATION,
      // A check-in lasts ~ answers x (AI time + THINK): about 30-60 s.
      preAllocatedVUs: Math.max(5, Math.ceil(PER_MIN * 0.75)),
      maxVUs: Math.max(20, PER_MIN * 3),
      gracefulStop: '2m',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
    checks: ['rate>0.98'],
    checkin_answer_ms: [`p(95)<${Number(__ENV.ANSWER_P95_MS || 8000)}`],
    'http_req_duration{name:checkin_start}': ['p(95)<1000'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

// Plausible answers to whatever the AI asks next (it adapts its questions).
const ANSWERS = [
  'I have had a fever and body ache for two days',
  'It is around 101 degrees, worse in the evening',
  'I also have a mild sore throat but no breathing problems',
  'I take metformin for diabetes, no other medicines',
  'No known allergies',
  'No, nothing else',
];

export function setup() {
  checkSeed();
}

export default function () {
  const p = randomItem(patients);
  const t0 = Date.now();
  const started = startCheckIn(p.token, randomItem(LANGUAGES));
  if (!started) return;

  let question = started.question;
  for (let i = 0; i < MAX_ANSWERS && question; i++) {
    sleep(THINK * (0.5 + Math.random()));
    const answer = question.options?.length ? question.options[0] : ANSWERS[i % ANSWERS.length];
    const res = http.post(
      `${BASE_URL}/api/citizen/sessions/${started.sessionId}/answer`,
      JSON.stringify({ answer, questionNumber: question.questionNumber }),
      { headers: authHeaders(p.token), tags: { name: 'checkin_answer' }, timeout: '90s' },
    );
    answerTime.add(res.timings.duration);
    if (!check(res, { 'answer accepted': (r) => r.status === 200 })) return;

    const data = res.json('data');
    if (data.emergency) emergencies.add(1);
    if (data.isComplete) {
      completed.add(1);
      checkinTime.add(Date.now() - t0);
      return;
    }
    question = data.nextQuestion;
  }
}
