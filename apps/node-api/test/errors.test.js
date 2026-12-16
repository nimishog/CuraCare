// The error handler: overload is a retryable 503, not a 500.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { errorHandler } from '../src/middleware/errorHandler.js';

function respond(err) {
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    errorHandler(err, { method: 'GET', originalUrl: '/api/x', id: 'r1' }, res, () => {});
  } finally {
    console.warn = warn;
  }
  return res;
}

describe('error handler', () => {
  test('no free database connection (P2028) is a 503 with Retry-After', () => {
    const res = respond(Object.assign(new Error('Unable to start a transaction in the given time.'), { code: 'P2028' }));
    assert.equal(res.code, 503);
    assert.equal(res.headers['retry-after'], '2');
    assert.doesNotMatch(res.body.message, /transaction/i, 'no internals in the message');
  });

  test('unknown errors stay a generic 500', () => {
    const error = console.error;
    console.error = () => {};
    try {
      const res = respond(new Error('boom'));
      assert.equal(res.code, 500);
      assert.equal(res.body.message, 'Something went wrong');
    } finally {
      console.error = error;
    }
  });
});

describe('row-level security guard', async () => {
  const { assertRlsEnforced, rlsBypassProblem } = await import('../src/config/prisma.js');

  test('superusers and BYPASSRLS roles are refused, ordinary roles pass', () => {
    assert.match(rlsBypassProblem({ user: 'postgres', rolsuper: true, rolbypassrls: true }), /superuser/);
    assert.match(rlsBypassProblem({ user: 'neondb_owner', rolsuper: false, rolbypassrls: true }), /BYPASSRLS/);
    assert.equal(rlsBypassProblem({ user: 'curacare_app', rolsuper: false, rolbypassrls: false }), null);
    assert.ok(rlsBypassProblem(undefined));
  });

  test('the test connection enforces RLS', async () => {
    await assertRlsEnforced();
  });
});

describe('log and input safety', async () => {
  const { logSafe } = await import('../src/utils/logSafe.js');
  const { isReservedDomain } = await import('../src/services/emailService.js');

  test('logSafe keeps a value on one line without control characters', () => {
    assert.equal(logSafe('GET /x\r\n[Error] forged line\u0007'), 'GET /x  [Error] forged line');
    assert.equal(logSafe('a'.repeat(1000)).length, 300);
  });

  test('reserved test domains are recognised without a backtracking regex', () => {
    for (const ok of ['demo@example.com', 'a@mail.example.org', 'lt-1@loadtest.invalid', 'x@host.test', 'y@box.localhost']) {
      assert.equal(isReservedDomain(ok), true, ok);
    }
    for (const real of ['someone@gmail.com', 'a@example.co', 'b@test', 'c@notexample.com']) {
      assert.equal(isReservedDomain(real), false, real);
    }
    const started = Date.now();
    isReservedDomain(`a@${'x.'.repeat(50000)}!`); // pathological for the old regex
    assert.ok(Date.now() - started < 100, 'linear time');
  });
});
