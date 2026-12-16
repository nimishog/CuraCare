// Log-injection protection: request-derived values go into log lines only
// through logSafe() (one line, no control characters, capped), and only as
// arguments to a constant format string, never as part of the format itself.
export function logSafe(value, limit = 300) {
  return String(value)
    .replace(/[\r\n]/g, ' ')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, '')
    .slice(0, limit);
}
