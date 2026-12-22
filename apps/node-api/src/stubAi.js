// Deterministic stand-in for the AI service (no Gemini calls). Used by the
// API and browser tests, docker-compose without API keys, and the load-test
// stack on AWS (UseStubAi=true), so load tests cost no AI tokens and measure
// CuraCare itself. Same contract as apps/ai-service:
//   POST /api/v1/intake/process  POST /api/v1/rag/embed  POST /api/v1/rag/answer
//   POST /api/v1/audio/transcribe  GET /health
//
// Local: node test/support/stubAi.js --port 8001 --key <INTERNAL_API_KEY>
// Lambda: src/lambda/stubAi.js
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

const DIMS = 768;
const EMERGENCY = ['chest pain', 'difficulty breathing', 'shortness of breath', 'unconscious', 'severe bleeding'];
const MAX_QUESTIONS = 3; // keep test conversations short

// Bag-of-words hashing embedding: texts sharing words get similar vectors.
export function embed(text) {
  const v = new Array(DIMS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const h = createHash('sha1').update(word).digest();
    v[h.readUInt16BE(0) % DIMS] += h[2] & 1 ? 1 : -1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

function intake(req) {
  const text = req.raw_transcript.toLowerCase();
  const prev = req.previous_structured_data ?? {};
  const hit = EMERGENCY.find((k) => text.includes(k));
  const n = req.question_count;
  const structured = {
    symptoms: [...(prev.symptoms ?? []), { name: req.raw_transcript.slice(0, 60), duration: '2 days', severity: 'mild', body_location: null }],
    chief_complaint: prev.chief_complaint || req.raw_transcript.slice(0, 120),
    history_present_illness: req.conversation_history.map((h) => `${h.question} ${h.answer}`).join(' '),
    past_medical_history: [],
    medications: [],
    allergies: [],
    red_flags: hit ? [hit] : [],
    clinical_summary: `Stub summary after ${n} answer(s).`,
    suggested_specialty: 'General Medicine',
  };
  const next = hit || n >= MAX_QUESTIONS ? null : {
    question: `Stub follow-up ${n + 1}: how severe is it?`,
    question_type: 'multiple_choice',
    options: ['Mild', 'Moderate', 'Severe', 'None of these'],
  };
  return {
    session_id: req.session_id,
    structured_data: structured,
    emergency: { is_emergency: Boolean(hit), flagged_reason: hit ? `Critical symptoms detected: ${hit}` : null, action: 'stub' },
    next_question: next,
    question_count: n + (next ? 1 : 0),
    is_complete: !next,
  };
}

function ragAnswer(req) {
  const used = req.contexts.slice(0, 3);
  return {
    answer: used.length ? `From your records: ${used.map((c) => c.text).join(' | ')}` : "I couldn't find that in your records.",
    citations: used.map((c) => c.id),
  };
}

// What the stub "hears", per check-in language. A recording whose file part
// contains the bytes "SILENCE" is treated as silent (an empty transcript).
const SPOKEN = {
  en: 'I have had a fever since yesterday',
  hi: 'मुझे कल से बुखार है',
  bn: 'আমার গতকাল থেকে জ্বর',
  ml: 'എനിക്ക് ഇന്നലെ മുതൽ പനി ഉണ്ട്',
  ta: 'எனக்கு நேற்றிலிருந்து காய்ச்சல்',
};

async function transcribe(req, calls) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  const text = raw.toString('latin1');
  const language = text.match(/name="language"\r\n\r\n(\w+)/)?.[1] ?? 'en';
  const fileType = text.match(/name="file"; filename="[^"]*"\r\nContent-Type: ([^\r]+)/)?.[1] ?? null;
  calls.push({ path: req.url, body: { language, fileType, bytes: raw.length } });
  return { status: 'success', raw_transcript: text.includes('SILENCE') ? '' : (SPOKEN[language] ?? SPOKEN.en) };
}

/** The stub's (req, res) handler. `calls` collects requests (for tests). */
export function createStubHandler({ key = '', calls = [] } = {}) {
  return async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/health') {
      return send(200, { status: 'healthy', service: 'CuraCare AI stub', models: { text: 'stub', rag: 'stub' } });
    }
    if (key && req.headers['x-internal-api-key'] !== key) return send(401, { detail: 'Invalid or missing internal API key' });
    if (req.url === '/api/v1/audio/transcribe') return send(200, await transcribe(req, calls));
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body;
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      return send(422, { detail: 'Invalid JSON' });
    }
    calls.push({ path: req.url, body });
    if (req.url === '/api/v1/intake/process') return send(200, intake(body));
    if (req.url === '/api/v1/rag/embed') return send(200, { embeddings: body.texts.map(embed), dimensions: DIMS });
    if (req.url === '/api/v1/rag/answer') return send(200, ragAnswer(body));
    return send(404, { detail: 'Not found' });
  };
}

/** Starts the stub as a local server; resolves to { url, port, calls, close() }. */
export async function startStubAi({ port = 0, key = '', host = '127.0.0.1' } = {}) {
  const calls = [];
  const server = createServer(createStubHandler({ key, calls }));
  await new Promise((resolve) => server.listen(port, host, resolve));
  const actual = server.address().port;
  return {
    port: actual,
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${actual}`,
    calls,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
