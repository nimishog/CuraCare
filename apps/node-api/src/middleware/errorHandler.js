import { ZodError } from 'zod';
import { logSafe } from '../utils/logSafe.js';

// Maps known Prisma error codes to HTTP responses.
const PRISMA_ERRORS = {
  P2002: [409, 'A record with this value already exists'],
  P2003: [400, 'Referenced record does not exist'],
  P2025: [404, 'Record not found'],
};

// Last-resort error handler. Keeps the error shape consistent and never
// leaks internals for 5xx errors.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: err.flatten().fieldErrors,
    });
  }

  // P2028: no database connection became free in time (overload). Tell the
  // client to retry shortly instead of reporting a server bug.
  if (err?.code === 'P2028') {
    console.warn('[Overload] %s %s: no database connection available (request %s)', logSafe(req.method), logSafe(req.originalUrl), logSafe(req.id));
    res.setHeader('Retry-After', '2');
    return res.status(503).json({ success: false, message: 'The service is busy. Please try again in a moment.' });
  }

  if (err?.code && PRISMA_ERRORS[err.code]) {
    const [status, message] = PRISMA_ERRORS[err.code];
    return res.status(status).json({ success: false, message });
  }

  // A recording (or other body) over the route's size limit
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'That recording is too long. Please keep answers under 90 seconds.' });
  }

  // Malformed JSON body from express.json()
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Malformed JSON body' });
  }

  const status = Number.isInteger(err?.status) && err.status >= 400 ? err.status : 500;
  if (status >= 500) {
    console.error('[Error] %s %s (request %s):', logSafe(req.method), logSafe(req.originalUrl), logSafe(req.id), err);
  }

  const body = {
    success: false,
    message: status >= 500 ? 'Something went wrong' : err.message || 'Request failed',
  };
  if (status < 500 && err.details) body.details = err.details;

  return res.status(status).json(body);
}

export { errorHandler };
