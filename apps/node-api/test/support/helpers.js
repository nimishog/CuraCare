// Shared helpers for the API tests. Each test file boots its own in-process
// API (real Express app + /ws server, real Postgres with RLS) and a stub AI
// service, so the tests are deterministic and free.
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { startStubAi } from './stubAi.js';

export const unique = (prefix = 't') => `${prefix}${randomBytes(4).toString('hex')}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Boots the stub AI + API. App modules are imported only after the env points
 * at the stub, because configuration is read at import time.
 */
export async function startTestApi() {
  const ai = await startStubAi({ key: process.env.AI_INTERNAL_API_KEY });
  process.env.AI_SERVICE_URL = ai.url;

  const { startLocalServer } = await import('../../src/localServer.js');
  const { testOutbox } = await import('../../src/services/emailService.js');
  const prisma = await import('../../src/config/prisma.js');

  const server = await startLocalServer({ port: 0 });
  const baseUrl = `http://127.0.0.1:${server.port}`;

  const ctx = {
    ai,
    baseUrl,
    prisma,
    outbox: testOutbox,

    async api(path, { method = 'GET', body, token, raw, headers = {} } = {}) {
      const res = await fetch(baseUrl + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...headers },
        body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, json, data: json.data, headers: res.headers };
    },

    /** Latest OTP code sent to `email` (captured by the test outbox). */
    /** Notices (emails without a code) sent to an address, oldest first. */
    notices(email) {
      return testOutbox.filter((m) => m.to === email && !m.code);
    },

    otp(email) {
      const msg = [...testOutbox].reverse().find((m) => m.to === email && m.code);
      if (!msg) throw new Error(`No OTP captured for ${email}`);
      return msg.code;
    },

    async registerPatient({ name = 'Test Patient', dob = '1990-05-17' } = {}) {
      const email = `${unique('pat')}@example.com`;
      await ctx.api('/api/auth/patient/send-otp', { method: 'POST', body: { email } });
      const verify = await ctx.api('/api/auth/patient/verify-otp', { method: 'POST', body: { email, otpCode: ctx.otp(email) } });
      const reg = await ctx.api('/api/auth/patient/register', {
        method: 'POST',
        body: { registrationToken: verify.data.registrationToken, fullName: name, dateOfBirth: dob },
      });
      if (reg.status !== 201) throw new Error(`registerPatient: ${JSON.stringify(reg.json)}`);
      return { email, token: reg.data.token, user: reg.data.user };
    },

    /** Registers a doctor through the API and approves them as an admin would. */
    async registerDoctor({ hospitalId, departmentId, name = 'Test Doctor', approve = true } = {}) {
      const email = `${unique('doc')}@example.com`;
      const password = 'Passw0rdX';
      await ctx.api('/api/auth/doctor/send-registration-otp', { method: 'POST', body: { email } });
      const reg = await ctx.api('/api/auth/doctor/register', {
        method: 'POST',
        body: {
          email, otpCode: ctx.otp(email), fullName: name, password, specialization: 'General Physician',
          hospitalIds: hospitalId ? [hospitalId] : [], departmentIds: departmentId ? [departmentId] : [],
        },
      });
      if (reg.status !== 201) throw new Error(`registerDoctor: ${JSON.stringify(reg.json)}`);
      if (approve) {
        await prisma.systemPrisma.doctorProfile.update({ where: { email }, data: { isActive: true } });
      }
      const token = approve ? await ctx.login(email, password) : await ctx.sessionFor(email);
      const profile = await prisma.systemPrisma.doctorProfile.findUnique({ where: { email } });
      return { email, password, token, profile, D_ID: reg.data.D_ID };
    },

    async createAdmin({ readOnly = false } = {}) {
      const { createWithLoginId } = await import('../../src/utils/idGenerator.js');
      const { hashPassword } = await import('../../src/utils/password.js');
      const email = `${unique('admin')}@example.com`;
      const password = 'Passw0rdX';
      const passwordHash = await hashPassword(password);
      const user = await createWithLoginId('A', (loginId) =>
        prisma.systemPrisma.user.create({ data: { loginId, role: 'ADMIN', email, passwordHash, emailVerified: true, readOnly } }),
      );
      return { id: user.id, email, password, token: await ctx.login(email, password) };
    },

    /** Signs in with email + password; returns the session token (throws on failure). */
    async login(email, password) {
      const r = await ctx.api('/api/auth/login', { method: 'POST', body: { email, password } });
      if (r.status !== 200) throw Object.assign(new Error(`login ${email}: ${r.status} ${JSON.stringify(r.json)}`), { status: r.status });
      return r.data.token;
    },

    /** A session for an account that can't sign in yet (e.g. a doctor awaiting approval). */
    async sessionFor(email) {
      const { createSession } = await import('../../src/services/sessionService.js');
      const user = await prisma.systemPrisma.user.findUnique({ where: { email } });
      return createSession(user.id);
    },

    /** Creates a hospital with one department (via the admin API). */
    async createFacility(adminToken) {
      const h = await ctx.api('/api/admin/hospitals', {
        method: 'POST', token: adminToken, body: { name: `Test Hospital ${unique('')}`, address: '1 Test Road', city: 'Testville' },
      });
      const d = await ctx.api('/api/admin/departments', {
        method: 'POST', token: adminToken, body: { name: `General Medicine ${unique('')}` },
      });
      await ctx.api(`/api/admin/hospitals/${h.data.hospital.id}/departments/${d.data.department.id}`, { method: 'POST', token: adminToken });
      return { hospital: h.data.hospital, department: d.data.department };
    },

    /** WebSocket client speaking the /ws protocol; collects events and replies. */
    socket(token, { sessionIds = [] } = {}) {
      const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws`, { headers: { Origin: 'http://localhost:5181' } });
      const client = { ws, events: [], replies: [] };
      client.ready = new Promise((resolve, reject) => {
        ws.on('error', reject);
        ws.on('open', () => ws.send(JSON.stringify({ action: 'auth', token })));
        ws.on('message', (m) => {
          const p = JSON.parse(m);
          if (p.type === 'auth_ok') {
            for (const id of sessionIds) ws.send(JSON.stringify({ action: 'subscribe', sessionId: id }));
            resolve(client);
          }
          (p.type === 'event' ? client.events : client.replies).push(p);
        });
      });
      client.send = (msg) => ws.send(JSON.stringify(msg));
      client.close = () => ws.close();
      return client;
    },

    async close() {
      await server.close();
      await ai.close();
      await prisma.basePrisma.$disconnect();
    },
  };
  return ctx;
}

/** Polls until `fn()` is truthy (for async WebSocket deliveries). */
export async function eventually(fn, { timeout = 3000, interval = 50 } = {}) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeout) return value;
    await sleep(interval);
  }
}
