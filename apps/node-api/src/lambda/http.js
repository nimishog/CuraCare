// AWS Lambda entry point for the REST API (invoked through a Lambda Function URL).
import serverless from 'serverless-http';
import { createApp } from '../app.js';
import { assertRlsEnforced } from '../config/prisma.js';

// Fails the cold start (every request then errors, with the reason in the logs)
// rather than serving patient data through a connection that bypasses RLS.
await assertRlsEnforced();

const app = createApp();

export const handler = serverless(app, {
  // Function URLs pass the client IP in requestContext.http.sourceIp
  request(request, event) {
    request.ip = event?.requestContext?.http?.sourceIp ?? request.ip;
  },
});
