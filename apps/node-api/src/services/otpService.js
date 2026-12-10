import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { systemPrisma as db } from '../config/prisma.js';
import env from '../config/env.js';
import { sendOtpEmail } from './emailService.js';
import { tooMany } from '../utils/httpError.js';

export const OTP_PURPOSES = ['REGISTER_DOCTOR', 'PATIENT_AUTH', 'PASSWORD_RESET'];

const hash = (value) => createHash('sha256').update(value).digest('hex');
const minutesAgo = (m) => new Date(Date.now() - m * 60_000);

// OTP codes live in Postgres (hashed). All limits are enforced from the
// stored rows, so they hold across any number of Lambda instances.
class OTPService {
  generateCode() {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  async send(email, purpose, requestIp) {
    const latest = await db.otpCode.findFirst({
      where: { email, purpose },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (latest) {
      const elapsed = (Date.now() - latest.createdAt.getTime()) / 1000;
      const remaining = Math.ceil(env.otp.resendCooldownSeconds - elapsed);
      if (remaining > 0) {
        throw tooMany('Please wait before requesting another code', { cooldownRemaining: remaining });
      }
    }

    const [perEmail, perIp] = await Promise.all([
      db.otpCode.count({ where: { email, createdAt: { gte: minutesAgo(60) } } }),
      requestIp ? db.otpCode.count({ where: { requestIp, createdAt: { gte: minutesAgo(60) } } }) : 0,
    ]);
    if (perEmail >= env.otp.maxPerEmailPerHour || perIp >= env.otp.maxPerIpPerHour) {
      throw tooMany('Too many verification codes requested. Please try again later.');
    }

    const code = this.generateCode();
    // Invalidate older codes for this email/purpose, then store the new one.
    await db.otpCode.updateMany({ where: { email, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
    const row = await db.otpCode.create({
      data: {
        email,
        purpose,
        codeHash: hash(code),
        requestIp,
        expiresAt: new Date(Date.now() + env.otp.expiresInMinutes * 60_000),
      },
    });

    try {
      await sendOtpEmail(email, code, purpose);
    } catch (err) {
      // The user never received it: remove the row so the cooldown doesn't apply.
      await db.otpCode.delete({ where: { id: row.id } }).catch(() => {});
      throw err;
    }

    // Opportunistic cleanup of old rows (keeps the table tiny without a cron job).
    db.otpCode.deleteMany({ where: { createdAt: { lt: minutesAgo(24 * 60) } } }).catch(() => {});
  }

  /** Returns true once for a correct code; invalidates the code after too many wrong guesses. */
  async verify(email, purpose, code) {
    const row = await db.otpCode.findFirst({
      where: { email, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!row || typeof code !== 'string') return false;

    const expected = Buffer.from(row.codeHash, 'hex');
    const actual = Buffer.from(hash(code), 'hex');
    if (!timingSafeEqual(expected, actual)) {
      const { attempts } = await db.otpCode.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
        select: { attempts: true },
      });
      if (attempts >= env.otp.maxAttempts) {
        await db.otpCode.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
        throw tooMany('Too many incorrect attempts. Please request a new code.');
      }
      return false;
    }

    // Consume atomically: only one concurrent request can win.
    const { count } = await db.otpCode.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    return count === 1;
  }
}

export const otpService = new OTPService();
