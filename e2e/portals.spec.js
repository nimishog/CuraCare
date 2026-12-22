import { expect, test } from '@playwright/test';
import { DEMO, URLS, latestOtp, signInPatient, signInWithPassword } from './support.js';

test.describe('citizen portal', () => {
  test('passwordless sign-in, overview, history and check-in form', async ({ page }) => {
    test.setTimeout(120_000); // may wait out an OTP cooldown on quick local re-runs
    await signInPatient(page);
    await expect(page.getByRole('heading', { name: /Priya/ })).toBeVisible();
    await expect(page.getByText('Recorded visits')).toBeVisible();

    await page.getByRole('button', { name: 'My history', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My medical history' })).toBeVisible();
    await expect(page.getByText('Gastritis').first()).toBeVisible();

    await page.getByRole('button', { name: 'Check in', exact: true }).first().click();
    const hospital = page.getByLabel('Hospital');
    await expect(hospital.locator('option')).not.toHaveCount(1);
    const languages = page.getByRole('group', { name: 'Language for questions' });
    await expect(languages.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    await languages.getByRole('button', { name: 'हिंदी' }).click();
    await expect(languages.getByRole('button', { name: 'हिंदी' })).toHaveAttribute('aria-pressed', 'true');

    // Choosing a doctor is optional: the list fills once a hospital is chosen.
    const doctor = page.getByRole('combobox', { name: /^Doctor/ });
    await expect(doctor).toBeDisabled();
    await hospital.selectOption({ label: 'CuraCare City Hospital, Bengaluru' });
    await expect(doctor.locator('option', { hasText: 'Dr. Ananya Rao' })).toHaveCount(1);
    await expect(doctor).toHaveValue('');
  });

  test('a spoken answer is recorded, uploaded and put in the answer box to check', async ({ page }) => {
    test.setTimeout(120_000);
    // The API route has its own tests (stub AI) and Gemini its live tests; here the
    // upload is checked and answered in the browser, so this runs without an AI key.
    let upload = null;
    await page.route('**/api/citizen/sessions/*/transcribe', async (route) => {
      const request = route.request();
      upload = { type: request.headers()['content-type'], bytes: request.postDataBuffer()?.length ?? 0 };
      await route.fulfill({ json: { success: true, data: { text: 'I have had a fever since yesterday' } } });
    });

    await signInPatient(page);
    await page.getByRole('button', { name: 'Check in', exact: true }).first().click();
    const hospital = page.getByLabel('Hospital');
    await expect(hospital.locator('option')).not.toHaveCount(1);
    await hospital.selectOption({ index: 1 });
    await page.getByRole('button', { name: /Begin/ }).click();

    await page.getByRole('button', { name: 'Speak your answer' }).click();
    await expect(page.getByText(/Listening… 0:0\d \/ 1:30/)).toBeVisible();
    await page.waitForTimeout(2500);
    await page.getByRole('button', { name: 'Stop' }).click();

    await expect(page.getByLabel('Your answer')).toHaveValue('I have had a fever since yesterday');
    await expect(page.getByText(/Check the text below/)).toBeVisible();
    expect(upload.type).toMatch(/^audio\/(webm|ogg|mp4)/);
    expect(upload.bytes).toBeGreaterThan(1000);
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

  test('the assigned doctor sees their emergency in the hospital panel', async ({ page }) => {
    await signInWithPassword(page, `${URLS.provider}/login`, DEMO.doctor);
    const panel = page.getByRole('region', { name: /Open emergencies at your hospital/ });
    await expect(panel.getByText('Assigned to you').first()).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Respond' }).first()).toBeEnabled();
  });

  test("another doctor at the hospital doesn't see an emergency assigned to a colleague", async ({ page }) => {
    // The demo emergency belongs to the demo doctor; the gastroenterologist works at the same hospital.
    await signInWithPassword(page, `${URLS.provider}/login`, { email: 'demo.gastro@example.com', password: DEMO.doctor.password });
    await expect(page.getByRole('heading', { name: 'Review queue' })).toBeVisible();
    await expect(page.getByText('Live alerts on')).toBeVisible();
    await expect(page.getByText(/chest pain, shortness of breath/)).toHaveCount(0);
  });

  test('doctor can search a patient and open their history', async ({ page }) => {
    await signInWithPassword(page, `${URLS.provider}/login`, DEMO.doctor);
    await page.getByRole('button', { name: 'Patients', exact: true }).click();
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
    await page.getByRole('button', { name: 'System', exact: true }).click();
    await expect(page.getByText('PostgreSQL + pgvector')).toBeVisible();
    await expect(page.getByText('Healthy').first()).toBeVisible();
  });
});

test.describe('hospital panel', () => {
  test('hospital admin sees their hospital, emergencies, doctors and departments', async ({ page }) => {
    await signInWithPassword(page, URLS.hospital, DEMO.hospital);
    await expect(page.getByRole('heading', { name: 'CuraCare City Hospital' })).toBeVisible();
    await expect(page.getByText('Open emergencies')).toBeVisible();
    await page.getByRole('button', { name: 'Emergencies', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Emergencies' })).toBeVisible();
    await page.getByRole('button', { name: 'Doctors', exact: true }).click();
    await expect(page.getByText('Dr. Ananya Rao')).toBeVisible();
    await page.getByRole('button', { name: 'Departments', exact: true }).click();
    await expect(page.getByText('General Medicine').first()).toBeVisible();
  });

  test('a doctor account cannot sign in to the hospital panel', async ({ page }) => {
    await signInWithPassword(page, URLS.hospital, DEMO.doctor);
    await expect(page.getByRole('alert')).toContainText(/can't sign in here/);
  });
});

test.describe('forgot password', () => {
  test('provider sign-in links to the reset flow, which emails a code', async ({ page }) => {
    await page.goto(`${URLS.provider}/login`);
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
    await page.getByLabel('Email').fill(`nobody.${Date.now()}@example.com`);
    await page.getByRole('button', { name: 'Send reset code' }).click();
    // Same screen whether or not the account exists (no account enumeration)
    await expect(page.getByText(/If an account exists for/)).toBeVisible();
    await expect(page.getByLabel('Digit 1')).toBeVisible();
    await page.getByRole('button', { name: 'Back to sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back, doctor' })).toBeVisible();
  });

  test('admin and hospital sign-in pages offer password reset', async ({ page }) => {
    for (const url of [URLS.admin, URLS.hospital]) {
      await page.goto(url);
      await page.getByRole('button', { name: 'Forgot password?' }).click();
      await expect(page.getByRole('button', { name: 'Send reset code' })).toBeVisible();
    }
  });
});

test.describe('clickable analytics tiles', () => {
  test('admin tiles open the related tab', async ({ page }) => {
    await signInWithPassword(page, URLS.admin, DEMO.admin);
    await page.getByRole('button', { name: /^Facilities: \d+/ }).click();
    await expect(page.getByRole('heading', { name: 'Facilities' })).toBeVisible();
    await page.goto(URLS.admin);
    await page.getByRole('button', { name: /^Active doctors: \d+/ }).click();
    await expect(page.getByRole('heading', { name: 'Doctors' })).toBeVisible();
    await expect(page).toHaveURL(/\/doctors\?status=(active|pending)/);
  });

  test('hospital tiles open the related tab', async ({ page }) => {
    await signInWithPassword(page, URLS.hospital, DEMO.hospital);
    await page.getByRole('button', { name: /^Open emergencies: \d+/ }).click();
    await expect(page.getByRole('heading', { name: 'Emergencies' })).toBeVisible();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await page.getByRole('button', { name: /^Departments offered: \d+/ }).click();
    await expect(page.getByRole('heading', { name: 'Departments' })).toBeVisible();
  });

  test('patient tiles open history and check-in', async ({ page }) => {
    test.setTimeout(120_000);
    await signInPatient(page);
    await page.getByRole('button', { name: /^Recorded visits: \d+/ }).click();
    await expect(page.getByRole('heading', { name: 'My medical history' })).toBeVisible();
  });
});

test.describe('hospital emergency authority', () => {
  // Uses the demo emergency; `npm run seed:demo` re-opens it afterwards.
  test('hospital admin assigns a doctor and closes the emergency', async ({ page }) => {
    await signInWithPassword(page, URLS.hospital, DEMO.hospital);
    await page.getByRole('button', { name: 'Emergencies', exact: true }).click();
    const assign = page.getByRole('combobox', { name: 'Assign a doctor' }).first();
    await expect(assign).toBeVisible();
    const option = await assign.locator('option').nth(1).getAttribute('value');
    await assign.selectOption(option);
    await expect(page.getByText(/Assigned to Dr\..*They have been alerted/)).toBeVisible();

    await page.getByRole('button', { name: 'Close emergency' }).first().click();
    await page.getByLabel('Action taken').fill('Moved to the emergency department (e2e)');
    await page.getByRole('button', { name: 'Close emergency' }).first().click();
    await expect(page.getByText(/Emergency closed/)).toBeVisible();
    await expect(page.getByText('Moved to the emergency department (e2e)').first()).toBeVisible();
  });
});

test.describe('assistant failures', () => {
  test('a failed answer offers Retry, and repeated failures make the chat wait', async ({ page }) => {
    await signInWithPassword(page, `${URLS.provider}/login`, DEMO.doctor);
    await page.getByRole('button', { name: 'Patients', exact: true }).click();
    await page.getByPlaceholder('Search patients…').fill('Priya');
    await page.getByRole('cell', { name: 'Priya Sharma' }).click();

    // The AI endpoint fails until we let it through.
    let fail = true;
    let calls = 0;
    await page.route('**/api/provider/patients/*/ask', async (route) => {
      calls++;
      if (fail) {
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{"success":false,"message":"busy"}' });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { answer: 'Recovered answer from the records.', sources: [] } }) });
    });

    const input = page.getByPlaceholder('Ask a question…');
    await input.fill('Any known allergies?');
    await page.getByRole('button', { name: 'Send' }).click();
    const error = page.getByRole('alert').filter({ hasText: "couldn't answer" });
    await expect(error).toBeVisible();

    // First failure: Retry works straight away. Second failure: a countdown.
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText(/You can try again in \d+s/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Send \(available in \d+s\)/ })).toBeDisabled();
    expect(calls).toBe(2);

    // After the wait, Retry succeeds and the chat is usable again.
    fail = false;
    await expect(page.getByRole('button', { name: 'Retry' })).toBeEnabled({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Recovered answer from the records.')).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: "couldn't answer" })).toHaveCount(0);
    expect(calls).toBe(3);
  });
});

test.describe('doctor patient access', () => {
  test('the patient list offers walk-in verification and rejects a wrong date of birth', async ({ page }) => {
    await signInWithPassword(page, `${URLS.provider}/login`, DEMO.doctor);
    await page.getByRole('button', { name: 'Patients', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My patients' })).toBeVisible();
    await page.getByLabel('Patient ID').fill('P_100001');
    await page.getByLabel('Date of birth').fill('1900-01-01');
    await page.getByRole('button', { name: 'Add patient' }).click();
    await expect(page.getByText('No patient matches this patient ID and date of birth')).toBeVisible();
  });
});

test.describe('demo accounts on the sign-in pages', () => {
  for (const [portal, heading] of [['provider', 'Review queue'], ['hospital', 'CuraCare City Hospital'], ['admin', 'Regional health analytics']]) {
    test(`${portal}: "Use demo account" fills the form and signs in`, async ({ page }) => {
      await page.goto(`${URLS[portal]}/${portal === 'admin' ? '' : 'login'}`);
      await page.getByRole('button', { name: 'Use demo account' }).click();
      await expect(page.getByLabel('Password', { exact: true })).not.toHaveValue('');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    });
  }
});

test('the demo admin is read-only: a banner, and the change controls are disabled', async ({ page }) => {
  await page.goto(URLS.admin);
  await page.getByRole('button', { name: 'Use demo account' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(/Read-only demo account/)).toBeVisible();
  await page.getByRole('button', { name: 'Facilities', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Create hospital admin' })).toBeDisabled();
  await page.getByRole('button', { name: 'Doctors', exact: true }).click();
  await page.getByRole('button', { name: 'all', exact: true }).click();
  const action = page.getByRole('button', { name: /^(Approve|Deactivate)$/ }).first();
  await expect(action).toBeDisabled();
});

test('anyone can request admin access, and admins see the request (the demo admin cannot decide it)', async ({ page }) => {
  const email = `want.admin.${Date.now()}@example.com`;
  await page.goto(URLS.admin);
  await page.getByRole('link', { name: 'Request it' }).click();
  await page.getByLabel('Full name').fill('Asha Verma');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Why do you need admin access?').fill('I coordinate the Pune region hospitals.');
  const since = Date.now() - 1000;
  await page.getByRole('button', { name: 'Send verification code' }).click();
  await page.getByLabel('Digit 1').waitFor();
  const code = await latestOtp(email, since);
  expect(code).toBeTruthy();
  await page.getByLabel('Digit 1').focus();
  await page.keyboard.type(code, { delay: 30 });
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();

  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Use demo account' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Admins', exact: true }).click();
  const card = page.locator('div.rounded-xl').filter({ hasText: email });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await expect(page.getByText('Read-only', { exact: true }).first()).toBeVisible();
});

test('hospital staff can request hospital admin access for their hospital', async ({ page }) => {
  const email = `want.hospital.${Date.now()}@example.com`;
  await page.goto(URLS.hospital);
  await page.getByRole('link', { name: 'Request hospital admin access' }).click();
  await page.getByLabel('Full name').fill('Kavya Iyer');
  await page.getByLabel('Work email').fill(email);
  const hospital = page.getByRole('combobox');
  await hospital.locator('option', { hasText: 'CuraCare City Hospital' }).waitFor({ state: 'attached' });
  await hospital.selectOption({ label: 'CuraCare City Hospital, Bengaluru' });
  await page.getByLabel('Your role at the hospital').fill('Outpatient department manager.');
  const since = Date.now() - 1000;
  await page.getByRole('button', { name: 'Send verification code' }).click();
  await page.getByLabel('Digit 1').waitFor();
  const code = await latestOtp(email, since);
  expect(code).toBeTruthy();
  await page.getByLabel('Digit 1').focus();
  await page.keyboard.type(code, { delay: 30 });
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();

  // The platform admins see it, marked with the hospital.
  await page.goto(URLS.admin);
  await page.getByRole('button', { name: 'Use demo account' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Admins', exact: true }).click();
  const card = page.locator('div.rounded-xl').filter({ hasText: email });
  await expect(card.getByText('Hospital admin · CuraCare City Hospital')).toBeVisible();
});
