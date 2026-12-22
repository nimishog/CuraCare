// Regenerates the README screenshots in docs/screenshots/ from the running stack.
//   npm run stack:up && npm run screenshots
// Uses the demo accounts (refreshed by `npm run seed:demo -w @curacare/node-api`).
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from '@playwright/test';
import { DEMO, URLS, latestOtp, signInPatient, signInWithPassword } from './support.js';

const OUT = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
mkdirSync(OUT, { recursive: true });

// A fake microphone (a tone) for the spoken-answer screenshot.
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const desktop = { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' };
const shots = [];
const shot = async (page, name, opts = {}) => {
  await page.screenshot({ path: `${OUT}${name}.png`, ...opts });
  shots.push(name);
  console.log(`  ✓ ${name}.png`);
};
const settle = (page, ms = 700) => page.waitForTimeout(ms);

async function landing() {
  const ctx = await browser.newContext(desktop);
  const page = await ctx.newPage();
  await page.goto(URLS.citizen);
  await page.getByText('Summary sent to Gastroenterology').waitFor({ timeout: 15_000 }); // hero animation finished
  await shot(page, 'landing');

  await page.getByRole('button', { name: 'Switch to light mode' }).first().click();
  await page.reload();
  await page.getByText('Summary sent to Gastroenterology').waitFor({ timeout: 15_000 });
  await shot(page, 'landing-light');
  await ctx.close();

  const mobile = await browser.newContext({ ...devices['Pixel 7'], colorScheme: 'dark' });
  const m = await mobile.newPage();
  await m.goto(URLS.citizen);
  await settle(m, 2500);
  await shot(m, 'landing-mobile');

  const portals = await browser.newContext(desktop);
  const pp = await portals.newPage();
  await pp.goto(URLS.citizen);
  await pp.locator('#portals').scrollIntoViewIfNeeded();
  await settle(pp, 1500);
  await shot(pp.locator('#portals'), 'landing-portals');
  await portals.close();
  await mobile.close();
}

async function citizen() {
  const ctx = await browser.newContext(desktop);
  const page = await ctx.newPage();
  await signInPatient(page);
  await page.getByText('Recorded visits').waitFor();
  await settle(page);
  await shot(page, 'citizen-overview');

  await page.getByRole('button', { name: 'My history' }).click();
  await page.getByText('Gastritis').first().waitFor();
  await settle(page, 900);
  await shot(page, 'citizen-history');

  await page.getByRole('button', { name: 'Check in' }).first().click();
  const hospital = page.getByLabel('Hospital');
  await hospital.locator('option', { hasText: 'CuraCare City Hospital' }).waitFor({ state: 'attached' });
  await hospital.selectOption({ label: 'CuraCare City Hospital, Bengaluru' });
  await page.getByRole('group', { name: 'Language for questions' }).getByRole('button', { name: 'हिंदी' }).click();
  await settle(page);
  await shot(page, 'citizen-checkin');

  await page.getByRole('button', { name: 'Ask my records' }).click();
  await page.getByRole('button', { name: 'What medicines am I currently taking?' }).click();
  try {
    await page.getByText(/Visit · \d{4}-\d{2}-\d{2}/).first().waitFor({ timeout: 60_000 }); // answer with sources
    await settle(page);
    await shot(page, 'citizen-assistant');
  } catch {
    // The answer needs the real AI service (a working GEMINI_API_KEY).
    console.log('  ! citizen-assistant.png kept: the assistant gave no answer (is GEMINI_API_KEY valid?)');
  }
  await ctx.close();

  // A spoken answer in Hindi. The fake microphone only plays a tone, which Gemini
  // rightly transcribes as no speech, so the transcript is supplied here: it is
  // what Gemini returned for a real Hindi recording (apps/ai-service/tests/fixtures/speech_hi.wav).
  const voice = await browser.newContext({ ...desktop, permissions: ['microphone'] });
  const vp = await voice.newPage();
  await vp.route('**/api/citizen/sessions/*/transcribe', (route) =>
    route.fulfill({ json: { success: true, data: { text: 'मुझे कल सुबह से सिरदर्द और हल्का बुखार है।' } } }));
  await signInPatient(vp);
  await vp.goto(`${URLS.citizen}/app/check-in`);
  const vh = vp.getByLabel('Hospital');
  await vh.locator('option', { hasText: 'CuraCare City Hospital' }).waitFor({ state: 'attached' });
  await vh.selectOption({ label: 'CuraCare City Hospital, Bengaluru' });
  await vp.getByRole('group', { name: 'Language for questions' }).getByRole('button', { name: 'हिंदी' }).click();
  await vp.getByRole('button', { name: /Begin/ }).click();
  await vp.getByRole('button', { name: 'Speak your answer' }).click();
  await vp.waitForTimeout(2000);
  await vp.getByRole('button', { name: 'Stop' }).click();
  await vp.getByText(/Check the text below/).waitFor();
  await settle(vp);
  await shot(vp, 'citizen-voice');
  await voice.close();
}

async function provider() {
  const ctx = await browser.newContext(desktop);
  const page = await ctx.newPage();
  await signInWithPassword(page, `${URLS.provider}/login`, DEMO.doctor);
  await page.getByText('AI intake summary').waitFor();
  await settle(page, 1200);
  await shot(page, 'provider-queue');

  await page.getByRole('button', { name: 'Patients' }).click();
  await page.getByPlaceholder('Search patients…').fill('Priya');
  await page.getByRole('cell', { name: 'Priya Sharma' }).click();
  await page.getByText('Log a visit').waitFor();
  await page.getByRole('button', { name: 'Any known allergies?' }).click();
  try {
    await page.getByText(/Visit · \d{4}-\d{2}-\d{2}/).first().waitFor({ timeout: 60_000 });
    await settle(page);
    await shot(page, 'provider-patient');
  } catch {
    console.log('  ! provider-patient.png kept: the AI gave no answer (is GEMINI_API_KEY valid?)');
  }
  await ctx.close();
}

async function admin() {
  const ctx = await browser.newContext(desktop);
  const page = await ctx.newPage();
  await signInWithPassword(page, URLS.admin, DEMO.admin);
  await page.getByRole('heading', { name: 'Regional health analytics' }).waitFor();
  await settle(page, 1200);
  await shot(page, 'admin-analytics');

  // A sample request to review (kept if it's already waiting from an earlier run).
  await requestAdminAccess({ fullName: 'Meera Joshi', email: 'meera.joshi@example.com', reason: 'I coordinate outpatient services for the Pune region and need the regional analytics.' });
  const catalog = await (await fetch(`${process.env.API_URL ?? 'http://localhost:5000'}/api/catalog/hospitals`)).json();
  const city = catalog.data.hospitals.find((h) => h.name === 'CuraCare City Hospital');
  await requestAdminAccess({ fullName: 'Rahul Desai', email: 'rahul.desai@example.com', reason: 'Outpatient department manager at City Hospital.', role: 'HOSPITAL_ADMIN', hospitalId: city.id });
  await page.getByRole('button', { name: 'Admins', exact: true }).click();
  await page.getByText('Rahul Desai').waitFor();
  await settle(page, 1000);
  await shot(page.locator('main div.rounded-2xl').filter({ hasText: 'Access requests' }).first(), 'admin-admins');
  await ctx.close();
}

async function requestAdminAccess({ fullName, email, reason, ...extra }) {
  const API = process.env.API_URL ?? 'http://localhost:5000';
  const since = Date.now() - 1000;
  const sent = await fetch(`${API}/api/auth/admin-access/send-otp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
  });
  if (sent.status === 409) return; // already waiting for review
  const code = await latestOtp(email, since);
  if (!code) throw new Error(`No code for ${email}`);
  const r = await fetch(`${API}/api/auth/admin-access/request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, otpCode: code, fullName, reason, ...extra }),
  });
  if (!r.ok) throw new Error(`Admin access request failed: ${r.status} ${await r.text()}`);
}

async function hospital() {
  const ctx = await browser.newContext(desktop);
  const page = await ctx.newPage();
  await signInWithPassword(page, URLS.hospital, DEMO.hospital);
  await page.getByText('Open emergencies').waitFor();
  await settle(page, 1200);
  await shot(page, 'hospital-overview');
  await ctx.close();

  const fp = await browser.newContext(desktop);
  const p = await fp.newPage();
  await p.goto(`${URLS.provider}/forgot-password`);
  await p.getByLabel('Email').fill(DEMO.doctor.email);
  await p.getByRole('button', { name: 'Send reset code' }).click();
  await p.getByLabel('Digit 1').waitFor();
  await settle(p);
  await shot(p, 'forgot-password');
  await fp.close();
}

try {
  console.log('Capturing screenshots…');
  await landing();
  await citizen();
  await provider();
  await admin();
  await hospital();
  console.log(`Saved ${shots.length} screenshots to docs/screenshots/`);
} finally {
  await browser.close();
}
