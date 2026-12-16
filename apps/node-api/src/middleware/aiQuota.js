import env from '../config/env.js';
import { systemPrisma } from '../config/prisma.js';

// Per-user and platform-wide daily limits on AI-backed requests. Counters live
// in Postgres (AiUsage), so they hold across every Lambda instance; the per-IP
// limiter in rateLimit.js counts per instance only. Every attempt counts, so
// retrying a failing request can't be used to get around the limit.

const secondsToUtcMidnight = () => {
  const now = new Date();
  return Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now) / 1000);
};

const limitFor = (role) => (role === 'DOCTOR' ? env.ai.dailyLimitDoctor : env.ai.dailyLimitPatient);

const bump = (tx, key) => tx.$queryRaw`
  INSERT INTO "AiUsage" ("key", "day", "count") VALUES (${key}, (now() AT TIME ZONE 'UTC')::date, 1)
  ON CONFLICT ("key", "day") DO UPDATE SET "count" = "AiUsage"."count" + 1
  RETURNING "count"`;

/** Express middleware: counts this request; 429 over the user's limit, 503 over the platform's. */
export async function aiQuota(req, res, next) {
  try {
    const limit = limitFor(req.user.role);
    const verdict = await systemPrisma.tx(async (tx) => {
      const [mine] = await bump(tx, `user:${req.user.id}`);
      if (mine.count > limit) return 'user';
      const [total] = await bump(tx, 'total');
      return total.count > env.ai.dailyLimitTotal ? 'total' : null;
    });
    if (!verdict) return next();

    res.setHeader('Retry-After', String(secondsToUtcMidnight()));
    if (verdict === 'user') {
      return res.status(429).json({
        success: false,
        message: `You've reached today's limit of ${limit} AI requests. It resets at midnight UTC.`,
      });
    }
    console.warn(`[AI quota] Platform daily limit of ${env.ai.dailyLimitTotal} reached`);
    return res.status(503).json({
      success: false,
      message: 'The AI assistant has reached its daily limit. Please try again tomorrow.',
    });
  } catch (err) {
    return next(err);
  }
}
