import { appendFileSync } from 'node:fs';
import nodemailer from 'nodemailer';
import env from '../config/env.js';
import { logSafe } from '../utils/logSafe.js';

// Test-only outbox: OTP emails are recorded instead of sent, so automated
// tests can read the code. Refused in production (see config/env.js).
export const testOutbox = [];
const outboxFile = process.env.EMAIL_OUTBOX_FILE;
const captureEmails = process.env.NODE_ENV === 'test' || Boolean(outboxFile);

const { smtp } = env.email;

// Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, SMTP_SECURE=true,
// SMTP_USER=<your gmail>, SMTP_PASS=<16-character App Password>.
// Needs host + credentials; a half-filled config falls back to the dev console.
const transporter = smtp.host && smtp.user && smtp.pass
  ? nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
      // Fail fast instead of hanging a Lambda invocation
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    })
  : null;

// Domains that can never receive mail (RFC 2606/6761). Checked by string
// operations rather than a regex, which could backtrack on crafted input.
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];
const RESERVED_TLDS = ['test', 'invalid', 'localhost', 'example'];
export function isReservedDomain(address) {
  const text = String(address).toLowerCase();
  const domain = text.slice(text.lastIndexOf('@') + 1);
  if (RESERVED_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return true;
  return domain.includes('.') && RESERVED_TLDS.includes(domain.slice(domain.lastIndexOf('.') + 1));
}

const PURPOSE_TEXT = {
  REGISTER_DOCTOR: 'complete your CuraCare provider registration',
  PATIENT_AUTH: 'sign in to CuraCare',
  PASSWORD_RESET: 'reset your CuraCare password',
  ADMIN_ACCESS: 'confirm your request for CuraCare admin access',
};

export function emailTransportName() {
  if (captureEmails) return 'test outbox';
  if (transporter) return `smtp (${smtp.host})`;
  return env.isProduction ? 'none' : 'console (dev)';
}

function otpHtml(code, action) {
  return `<!doctype html><html><body style="margin:0;background:#0b1120;font-family:Segoe UI,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
  <table width="440" cellpadding="0" cellspacing="0" style="background:#111827;border-radius:16px;padding:32px;color:#e5e7eb">
    <tr><td style="font-size:20px;font-weight:700;color:#5eead4">CuraCare</td></tr>
    <tr><td style="padding-top:16px;font-size:15px;line-height:1.6">Use this code to ${action}:</td></tr>
    <tr><td style="padding:20px 0;font-size:36px;letter-spacing:10px;font-weight:700;color:#fff">${code}</td></tr>
    <tr><td style="font-size:13px;color:#9ca3af;line-height:1.6">The code expires in ${env.otp.expiresInMinutes} minutes.
      If you didn't request it, you can ignore this email. CuraCare staff will never ask you for this code.</td></tr>
  </table></td></tr></table></body></html>`;
}

export async function sendOtpEmail(to, code, purpose) {
  const action = PURPOSE_TEXT[purpose] || 'continue';

  if (captureEmails) {
    const message = { to, code, purpose, sentAt: new Date().toISOString() };
    testOutbox.push(message);
    // Test-only (refused in production by config/env.js): lets browser tests read codes.
    if (outboxFile) appendFileSync(outboxFile, `${JSON.stringify(message)}\n`);
    return;
  }

  // Demo/test accounts use reserved domains that can never receive mail
  // (RFC 2606/6761). Outside production, log their codes instead of sending,
  // which would only bounce and waste the Gmail quota.
  if (!env.isProduction && isReservedDomain(to)) {
    console.log('[OTP][dev] %s %s code for %s: %s  (reserved test domain, not emailed)', new Date().toISOString(), logSafe(purpose), logSafe(to), code);
    return;
  }

  if (transporter) {
    await transporter.sendMail({
      from: env.email.from,
      to,
      subject: `${code} is your CuraCare verification code`,
      text: `Use ${code} to ${action}. The code expires in ${env.otp.expiresInMinutes} minutes.\n\nIf you didn't request this, ignore this email.`,
      html: otpHtml(code, action),
    });
    return;
  }

  if (env.isProduction) {
    throw new Error('No email transport configured (set SMTP_* variables)');
  }
  console.log('[OTP][dev] %s %s code for %s: %s  (configure SMTP_* in .env to send real emails)', new Date().toISOString(), logSafe(purpose), logSafe(to), code);
}

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function noticeHtml(paragraphs) {
  const rows = paragraphs
    .map((p) => `<tr><td style="padding-top:14px;font-size:15px;line-height:1.6">${escapeHtml(p)}</td></tr>`)
    .join('');
  return `<!doctype html><html><body style="margin:0;background:#0b1120;font-family:Segoe UI,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
  <table width="480" cellpadding="0" cellspacing="0" style="background:#111827;border-radius:16px;padding:32px;color:#e5e7eb">
    <tr><td style="font-size:20px;font-weight:700;color:#5eead4">CuraCare</td></tr>${rows}
  </table></td></tr></table></body></html>`;
}

/**
 * Sends a plain notice (no code), e.g. about an admin access request. Same
 * delivery rules as codes: captured in tests, logged for reserved domains and
 * without SMTP outside production. Text from users is HTML-escaped.
 */
export async function sendNoticeEmail(to, subject, paragraphs) {
  if (captureEmails) {
    const message = { to, subject, text: paragraphs.join('\n\n'), sentAt: new Date().toISOString() };
    testOutbox.push(message);
    if (outboxFile) appendFileSync(outboxFile, `${JSON.stringify(message)}\n`);
    return;
  }
  if ((!env.isProduction && isReservedDomain(to)) || (!transporter && !env.isProduction)) {
    console.log('[Email][dev] %s to %s: %s', new Date().toISOString(), logSafe(to), logSafe(subject));
    return;
  }
  if (isReservedDomain(to)) return; // never deliverable
  if (!transporter) throw new Error('No email transport configured (set SMTP_* variables)');
  await transporter.sendMail({ from: env.email.from, to, subject, text: paragraphs.join('\n\n'), html: noticeHtml(paragraphs) });
}

export async function verifyEmailTransport() {
  if (!transporter) return false;
  await transporter.verify();
  return true;
}
