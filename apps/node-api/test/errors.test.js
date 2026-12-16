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
