// AWS Lambda entry point for the REST API (invoked through a Lambda Function URL).
import serverless from 'serverless-http';
import { createApp } from '../app.js';

const app = createApp();

export const handler = serverless(app, {
  // Function URLs pass the client IP in requestContext.http.sourceIp
  request(request, event) {
    request.ip = event?.requestContext?.http?.sourceIp ?? request.ip;
  },
});
