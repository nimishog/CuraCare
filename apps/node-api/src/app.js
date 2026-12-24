import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';

import env from './config/env.js';
import authRoutes from './routes/authRoutes.js';
import citizenRoutes from './routes/citizenRoutes.js';
import providerRoutes from './routes/providerRoutes.js';
import hospitalRoutes from './routes/hospitalRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import catalogRoutes from './routes/catalogRoutes.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler } from './middleware/errorHandler.js';

// Builds the Express app. It has no side effects, so the same app runs
// locally (server.js) and on AWS Lambda (lambda/http.js).
export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);

  // On Lambda, CORS is answered by the Function URL configuration instead.
  if (!env.isLambda) app.use(
    cors({
      origin: env.frontendUrls,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
      // Lets the portals read how long to wait after a 429/503.
      exposedHeaders: ['Retry-After', 'X-Request-ID'],
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    const incoming = req.headers['x-request-id'];
    req.id = typeof incoming === 'string' && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-ID', req.id);
    next();
  });

  app.get('/health', (req, res) => {
    res.status(200).json({ success: true, message: 'CuraCare API Gateway is running', release: env.release });
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth', authRoutes);
  app.use('/api/catalog', catalogRoutes);
  app.use('/api/citizen', citizenRoutes);
  app.use('/api/provider', providerRoutes);
  app.use('/api/hospital', hospitalRoutes);
  app.use('/api/admin', adminRoutes);

  app.use((req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
  app.use(errorHandler);

  return app;
}
