// AWS Lambda entry point for the stub AI service (load-test stack only,
// UseStubAi=true): same contract as the real AI service, no Gemini/Groq calls.
import serverless from 'serverless-http';
import { createStubHandler } from '../stubAi.js';

export const handler = serverless(createStubHandler({ key: process.env.INTERNAL_API_KEY || '' }));
