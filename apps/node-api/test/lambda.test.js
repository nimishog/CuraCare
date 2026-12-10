// Invokes the AWS Lambda handlers with synthetic events (Function URL,
// API Gateway WebSocket, EventBridge Scheduler) against the test database.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startStubAi } from './support/stubAi.js';

let ai;
let http;
let ws;
let jobs;
let prisma;

before(async () => {
  ai = await startStubAi({ key: process.env.AI_INTERNAL_API_KEY });
  process.env.AI_SERVICE_URL = ai.url;
  process.env.AWS_LAMBDA_FUNCTION_NAME = 'curacare-test';
  ({ handler: http } = await import('../src/lambda/http.js'));
  ({ handler: ws } = await import('../src/lambda/ws.js'));
  ({ handler: jobs } = await import('../src/lambda/jobs.js'));
  prisma = await import('../src/config/prisma.js');
});

after(async () => {
  await ai.close();
  await prisma.basePrisma.$disconnect();
});

const urlEvent = (method, path, body) => ({
  version: '2.0',
  routeKey: '$default',
  rawPath: path,
  rawQueryString: '',
  headers: { 'content-type': 'application/json', host: 'abc.lambda-url.ap-south-1.on.aws' },
  requestContext: { http: { method, path, sourceIp: '203.0.113.9' }, domainName: 'abc.lambda-url.ap-south-1.on.aws' },
  body: body ? JSON.stringify(body) : undefined,
  isBase64Encoded: false,
});

describe('HTTP handler (Lambda Function URL)', () => {
  test('serves the health check', async () => {
    const r = await http(urlEvent('GET', '/health'), {});
    assert.equal(r.statusCode, 200);
    assert.equal(JSON.parse(r.body).success, true);
  });

  test('serves the public catalog from the database', async () => {
    const r = await http(urlEvent('GET', '/api/catalog/hospitals'), {});
    assert.equal(r.statusCode, 200);
    assert.ok(Array.isArray(JSON.parse(r.body).data.hospitals));
  });

  test('enforces auth', async () => {
    assert.equal((await http(urlEvent('GET', '/api/citizen/history'), {})).statusCode, 401);
  });

  test('records the client IP from the Function URL event for rate limits', async () => {
    const email = `lambda${Date.now()}@example.com`;
    const r = await http(urlEvent('POST', '/api/auth/patient/send-otp', { email }), {});
    assert.equal(r.statusCode, 200);
    const row = await prisma.systemPrisma.otpCode.findFirst({ where: { email } });
    assert.equal(row.requestIp, '203.0.113.9');
  });
});

describe('WebSocket handler (API Gateway)', () => {
  const ctx = (routeKey, body) => ({
    requestContext: { routeKey, connectionId: `test-${process.pid}`, domainName: 'xyz.execute-api.ap-south-1.amazonaws.com', stage: 'prod' },
    body,
  });

  test('$connect stores and $disconnect removes the connection', async () => {
    assert.equal((await ws(ctx('$connect'))).statusCode, 200);
    assert.ok(await prisma.systemPrisma.wsConnection.findUnique({ where: { connectionId: `test-${process.pid}` } }));
    assert.equal((await ws(ctx('$disconnect'))).statusCode, 200);
    assert.equal(await prisma.systemPrisma.wsConnection.findUnique({ where: { connectionId: `test-${process.pid}` } }), null);
  });
});

describe('jobs handler (EventBridge Scheduler)', () => {
  test('sweep runs without errors', async () => {
    const r = await jobs({ type: 'sweep' });
    assert.equal(typeof r.swept, 'number');
  });

  test('escalating an unknown alert is a no-op', async () => {
    const r = await jobs({ type: 'escalate', alertId: '00000000-0000-0000-0000-000000000000' });
    assert.equal(r.escalated, false);
  });

  test('unknown events are ignored', async () => {
    assert.deepEqual(await jobs({ type: 'mystery' }), { ignored: true });
  });
});
