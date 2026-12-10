import { expect, test } from '@playwright/test';
import { DEMO, URLS, signInPatient, signInWithPassword } from './support.js';

test.describe('citizen portal', () => {
  test('passwordless sign-in, overview, history and check-in form', async ({ page }) => {
    test.setTimeout(120_000); // may wait out an OTP cooldown on quick local re-runs
    await signInPatient(page);
    await expect(page.getByRole('heading', { name: /Priya/ })).toBeVisible();
    await expect(page.getByText('Recorded visits')).toBeVisible();

    await page.getByRole('button', { name: 'My history' }).click();
    await expect(page.getByRole('heading', { name: 'My medical history' })).toBeVisible();
    await expect(page.getByText('Gastritis').first()).toBeVisible();

    await page.getByRole('button', { name: 'Check in' }).first().click();
    const hospital = page.getByLabel('Hospital');
    await expect(hospital.locator('option')).not.toHaveCount(1);
    const languages = page.getByRole('group', { name: 'Language for questions' });
    await expect(languages.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    await languages.getByRole('button', { name: 'हिंदी' }).click();
    await expect(languages.getByRole('button', { name: 'हिंदी' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('a wrong code is rejected', async ({ page }) => {
    await page.goto(`${URLS.citizen}/login`);
    await page.getByLabel('Email address').fill(`wrong.${Date.now()}@example.com`);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('Digit 1').focus();
    await page.keyboard.type('000000', { delay: 30 });
    await expect(page.getByRole('alert')).toContainText(/Invalid or expired/);
  });
});

test.describe('provider portal', () => {
  test('doctor sees the review queue with the AI summary', async ({ page }) => {
    await signInWithPassword(page, `${URLS.provider}/login`, DEMO.doctor);
    await expect(page.getByRole('heading', { name: 'Review queue' })).toBeVisible();
    await expect(page.getByText('Live alerts on')).toBeVisible();
    await expect(page.getByText('AI intake summary')).toBeVisible();
  });

  test('doctor can search a patient and open their history', async ({ page }) => {
    await signInWithPassword(page, `${URLS.provider}/login`, DEMO.doctor);
    await page.getByRole('button', { name: 'Patients' }).click();
    await page.getByPlaceholder('Search patients…').fill('Priya');
    await page.getByRole('cell', { name: 'Priya Sharma' }).click();
    await expect(page.getByText('Log a visit')).toBeVisible();
    await expect(page.getByText('Iron-deficiency anaemia')).toBeVisible();
  });

  test('wrong password shows an error', async ({ page }) => {
    await signInWithPassword(page, `${URLS.provider}/login`, { email: DEMO.doctor.email, password: 'Wrong123' });
    await expect(page.getByRole('alert')).toContainText('Invalid email or password');
  });
});

test.describe('admin portal', () => {
  test('analytics with accessible chart tables', async ({ page }) => {
    await signInWithPassword(page, URLS.admin, DEMO.admin);
    await expect(page.getByRole('heading', { name: 'Regional health analytics' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Check-ins per day/ })).toBeVisible();
    await page.getByRole('button', { name: 'Table' }).first().click();
    await expect(page.getByRole('columnheader', { name: 'Check-ins' })).toBeVisible();
  });

  test('system page shows component health', async ({ page }) => {
    await signInWithPassword(page, URLS.admin, DEMO.admin);
    await page.getByRole('button', { name: 'System' }).click();
    await expect(page.getByText('PostgreSQL + pgvector')).toBeVisible();
    await expect(page.getByText('Healthy').first()).toBeVisible();
  });
});
