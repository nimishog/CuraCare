import { ZodError } from 'zod';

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

  if (err?.code && PRISMA_ERRORS[err.code]) {
    const [status, message] = PRISMA_ERRORS[err.code];
    return res.status(status).json({ success: false, message });
  }

  // Malformed JSON body from express.json()
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Malformed JSON body' });
  }

  const status = Number.isInteger(err?.status) && err.status >= 400 ? err.status : 500;
  if (status >= 500) {
    console.error(`[Error] ${req.method} ${req.originalUrl} (request ${req.id}):`, err);
  }

  const body = {
    success: false,
    message: status >= 500 ? 'Something went wrong' : err.message || 'Request failed',
  };
  if (status < 500 && err.details) body.details = err.details;

  return res.status(status).json(body);
}

export { errorHandler };
