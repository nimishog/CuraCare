import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Send } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, AuthLayout, Button, Field, Input, OtpInput, Textarea } from '@curacare/ui';

// Asking to become a platform admin: details, then the emailed code. A full
// admin approves it in Admins; the new admin then sets a password with
// "Forgot password?" on the sign-in page.
export default function RequestAccess() {
  const [step, setStep] = useState('form');
  const [form, setForm] = useState({ fullName: '', email: '', reason: '' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const run = async (fn) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const sendCode = (e) => {
    e.preventDefault();
    run(async () => {
      try {
        await api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email: form.email }, auth: false });
      } catch (err) {
        // A code sent moments ago is still valid: carry on to the code step.
        if (!(err.status === 429 && err.body?.details?.cooldownRemaining)) throw err;
      }
      setStep('code');
    });
  };

  const submit = (otpCode = code) =>
    run(async () => {
      const data = await api('/api/auth/admin-access/request', {
        method: 'POST',
        auth: false,
        body: { email: form.email, otpCode, fullName: form.fullName.trim(), reason: form.reason.trim() },
      });
      setDone(data.message);
      setStep('done');
    });

  const titles = { form: 'Request admin access', code: 'Verify your email', done: 'Request sent' };
  const subtitles = {
    form: 'An existing CuraCare admin reviews every request.',
    code: `Enter the code sent to ${form.email}.`,
    done: '',
  };

  return (
    <AuthLayout
      portal="Admin"
      title={titles[step]}
      subtitle={subtitles[step]}
      footer={<>Already an admin? <Link to="/" className="font-medium text-brand">Sign in</Link></>}
    >
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}

      {step === 'form' && (
        <form onSubmit={sendCode} className="space-y-4">
          <Field label="Full name"><Input required autoFocus autoComplete="name" value={form.fullName} onChange={set('fullName')} /></Field>
          <Field label="Work email"><Input type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></Field>
          <Field label="Why do you need admin access?" hint="At least 10 characters. The reviewing admin sees this.">
            <Textarea required minLength={10} maxLength={1000} rows={3} value={form.reason} onChange={set('reason')} />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy} icon={Send}>Send verification code</Button>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-4">
          <OtpInput value={code} onChange={(v) => { setCode(v); if (v.length === 6) submit(v); }} disabled={busy} />
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={code.length !== 6}>Send request</Button>
          <button type="button" onClick={() => { setStep('form'); setCode(''); }} className="w-full cursor-pointer text-sm text-muted hover:text-fg">
            Change details
          </button>
        </form>
      )}

      {step === 'done' && (
        <div className="space-y-4 text-center">
          <CheckCircle2 className="mx-auto size-12 text-ok" aria-hidden="true" />
          <p className="text-sm text-muted">{done}</p>
          <p className="text-sm text-muted">
            Once approved, open this page and use <span className="font-medium text-fg">Forgot password?</span> with {form.email} to set your password.
          </p>
        </div>
      )}
    </AuthLayout>
  );
}
