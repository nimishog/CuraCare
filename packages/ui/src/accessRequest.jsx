import { useState } from 'react';
import { CheckCircle2, Send } from 'lucide-react';
import { Alert, Button, Field, Input, Select, Textarea } from './primitives.jsx';
import { OtpInput } from './data.jsx';

/**
 * Asking for an admin role: details, then the emailed code. A platform admin
 * reviews the request; once approved, the person sets a password with
 * "Forgot password?" on the sign-in page.
 *
 * sendCode(email) and submit({ email, otpCode, fullName, reason, hospitalId })
 * call the API (and throw ApiError-like errors). Pass `hospitals` to ask which
 * hospital the person will run (hospital-admin requests).
 */
export function AccessRequestFlow({ sendCode, submit, hospitals, onStepChange, reasonLabel = 'Why do you need admin access?' }) {
  const [step, setStepState] = useState('form');
  const [form, setForm] = useState({ fullName: '', email: '', reason: '', hospitalId: '' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const setStep = (next) => { setStepState(next); onStepChange?.(next, form.email); };
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const run = async (fn) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const onSend = (e) => {
    e.preventDefault();
    run(async () => {
      try {
        await sendCode(form.email);
      } catch (err) {
        // A code sent moments ago is still valid: carry on to the code step.
        if (!(err.status === 429 && err.body?.details?.cooldownRemaining)) throw err;
      }
      setStep('code');
    });
  };

  const onSubmit = (otpCode = code) =>
    run(async () => {
      const result = await submit({
        email: form.email,
        otpCode,
        fullName: form.fullName.trim(),
        reason: form.reason.trim(),
        ...(hospitals && { hospitalId: form.hospitalId }),
      });
      setDone(result?.message ?? "Request sent. You'll get an email when it's decided.");
      setStep('done');
    });

  return (
    <>
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}

      {step === 'form' && (
        <form onSubmit={onSend} className="space-y-4">
          <Field label="Full name"><Input required autoFocus autoComplete="name" value={form.fullName} onChange={set('fullName')} /></Field>
          <Field label="Work email"><Input type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></Field>
          {hospitals && (
            <Field label="Hospital">
              <Select required value={form.hospitalId} onChange={set('hospitalId')}>
                <option value="" disabled>{hospitals.length ? 'Select your hospital' : 'Loading hospitals…'}</option>
                {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}{h.city ? `, ${h.city}` : ''}</option>)}
              </Select>
            </Field>
          )}
          <Field label={reasonLabel} hint="At least 10 characters. The reviewing admin sees this.">
            <Textarea required minLength={10} maxLength={1000} rows={3} value={form.reason} onChange={set('reason')} />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy} icon={Send}>Send verification code</Button>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} className="space-y-4">
          <OtpInput value={code} onChange={(v) => { setCode(v); if (v.length === 6) onSubmit(v); }} disabled={busy} />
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
            Once approved, come back to the sign-in page and use <span className="font-medium text-fg">Forgot password?</span> with {form.email} to set your password.
          </p>
        </div>
      )}
    </>
  );
}
