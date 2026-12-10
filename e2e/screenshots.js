// Regenerates the README screenshots in docs/screenshots/ from the running stack.
//   npm run stack:up && npm run screenshots
// Uses the demo accounts (refreshed by `npm run seed:demo -w @curacare/node-api`).
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from '@playwright/test';
import { DEMO, URLS, signInPatient, signInWithPassword } from './support.js';

const OUT = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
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
  await page.getByText(/Visit · \d{4}-\d{2}-\d{2}/).first().waitFor({ timeout: 60_000 }); // answer with sources
  await settle(page);
  await shot(page, 'citizen-assistant');
  await ctx.close();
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
  await page.getByText(/Visit · \d{4}-\d{2}-\d{2}/).first().waitFor({ timeout: 60_000 });
  await settle(page);
  await shot(page, 'provider-patient');
  await ctx.close();
}

async function admin() {
  const ctx = await browser.newContext(desktop);
  const page = await ctx.newPage();
  await signInWithPassword(page, URLS.admin, DEMO.admin);
  await page.getByRole('heading', { name: 'Regional health analytics' }).waitFor();
  await settle(page, 1200);
  await shot(page, 'admin-analytics');
  await ctx.close();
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
