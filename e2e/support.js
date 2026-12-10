import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const URLS = {
  citizen: process.env.CITIZEN_URL ?? 'http://localhost:5180',
  provider: process.env.PROVIDER_URL ?? 'http://localhost:5181',
  admin: process.env.ADMIN_URL ?? 'http://localhost:5182',
  hospital: process.env.HOSPITAL_URL ?? 'http://localhost:5183',
};

// Demo accounts from `npm run seed:demo` (password Demo@1234). If you changed the
// demo passwords locally, set E2E_DEMO_PASSWORD (and optionally the per-role ones).
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD || 'Demo@1234';

export const DEMO = {
  patient: process.env.E2E_PATIENT_EMAIL || 'demo.patient@example.com',
  doctor: {
    email: process.env.E2E_DOCTOR_EMAIL || 'demo.doctor@example.com',
    password: process.env.E2E_DOCTOR_PASSWORD || DEMO_PASSWORD,
  },
  admin: {
    email: process.env.E2E_ADMIN_EMAIL || 'demo.admin@example.com',
    password: process.env.E2E_ADMIN_PASSWORD || DEMO_PASSWORD,
  },
  hospital: {
    email: process.env.E2E_HOSPITAL_EMAIL || 'demo.hospital@example.com',
    password: process.env.E2E_HOSPITAL_PASSWORD || DEMO_PASSWORD,
  },
};

// Where the API records OTP codes outside production:
//   CI: EMAIL_OUTBOX_FILE (JSON lines); local stack: the dev console log.
const OUTBOX = process.env.EMAIL_OUTBOX_FILE;
const DEV_LOG = fileURLToPath(new URL('../.dev/logs/api.log', import.meta.url));

export async function latestOtp(email, since = 0, { attempts = 40 } = {}) {
  for (let i = 0; i < attempts; i++) {
    let code;
    if (OUTBOX && existsSync(OUTBOX)) {
      const msgs = readFileSync(OUTBOX, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
      code = msgs.filter((m) => m.to === email && Date.parse(m.sentAt) >= since).at(-1)?.code;
    } else if (existsSync(DEV_LOG)) {
      const line = readFileSync(DEV_LOG, 'utf8').split('\n').filter((l) => l.includes(`code for ${email}:`)).at(-1);
      const sentAt = Date.parse(line?.match(/\[OTP\]\[dev\] (\S+)/)?.[1] ?? '');
      if (sentAt >= since) code = line.match(/: (\d{6})/)?.[1];
    }
    if (code) return code;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

export async function signInPatient(page, email = DEMO.patient) {
  await page.goto(`${URLS.citizen}/login`);
  await page.getByLabel('Email address').fill(email);
  let since = Date.now() - 1000;
  await page.getByRole('button', { name: 'Send code' }).click();
  // Either the code step appears, or the server refuses (rate limit, network).
  const refusal = page.getByRole('alert').filter({ hasText: /too many|try again later|cannot reach/i });
  await page.getByLabel('Digit 1').or(refusal).first().waitFor();
  if (await refusal.count()) throw new Error(`Sign-in refused: ${await refusal.first().textContent()}`);
  let code = await latestOtp(email, since, { attempts: 12 });
  if (!code) {
    // A code was sent moments ago (e.g. a quick local re-run): wait out the cooldown, then resend.
    const resend = page.getByRole('button', { name: /Resend/ });
    const secs = Number((await resend.textContent()).match(/\d+/)?.[0] ?? 0);
    await page.waitForTimeout((secs + 1) * 1000);
    since = Date.now() - 1000;
    await resend.click();
    code = await latestOtp(email, since);
  }
  if (!code) throw new Error(`No OTP found for ${email}`);
  await page.getByLabel('Digit 1').focus();
  await page.keyboard.type(code, { delay: 30 });
  await page.waitForURL(/\/app/);
}

export async function signInWithPassword(page, url, { email, password }) {
  await page.goto(url);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
