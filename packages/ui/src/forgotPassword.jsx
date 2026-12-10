import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, CheckCircle2, KeyRound, Mail } from 'lucide-react';
import { Alert, Button, Field, Input, PasswordInput } from './primitives.jsx';
import { OtpInput } from './data.jsx';

const RULES = [
  [(p) => p.length >= 8, '8+ characters'],
  [(p) => /[A-Z]/.test(p), 'an uppercase letter'],
  [(p) => /[0-9]/.test(p), 'a number'],
];

/**
 * Email -> code -> new password. Portal-agnostic: the app passes
 *   requestCode(email) and resetPassword({ email, otpCode, newPassword }),
 *   onBack() to return to sign-in.
 */
export function ForgotPasswordFlow({ requestCode, resetPassword, onBack, initialEmail = '' }) {
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const send = (e) => {
    e?.preventDefault();
    run(async () => {
      await requestCode(email.trim().toLowerCase());
      setCooldown(60);
      setStep('reset');
    });
  };

  const missing = RULES.filter(([ok]) => !ok(password)).map(([, m]) => m);
  const submit = (e) => {
    e.preventDefault();
    if (missing.length) return setError(`Password needs ${missing.join(', ')}.`);
    if (password !== confirm) return setError('Passwords do not match.');
    run(async () => {
      await resetPassword({ email: email.trim().toLowerCase(), otpCode: code, newPassword: password });
      setStep('done');
    });
  };

  return (
    <div>
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      <AnimatePresence mode="wait">
        {step === 'email' && (
          <motion.form key="email" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} onSubmit={send} className="space-y-4">
            <Field label="Email" hint="We'll email you a 6-digit code to reset your password.">
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
                <Input type="email" required autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="pl-10" />
              </div>
            </Field>
            <Button type="submit" size="lg" className="w-full" loading={busy} icon={KeyRound}>Send reset code</Button>
          </motion.form>
        )}

        {step === 'reset' && (
          <motion.form key="reset" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} onSubmit={submit} className="space-y-4">
            <Alert>If an account exists for <strong>{email}</strong>, we sent it a code. Check spam too.</Alert>
            <Field label="Code"><OtpInput value={code} onChange={setCode} disabled={busy} /></Field>
            <Field label="New password" hint={password ? (missing.length ? `Needs ${missing.join(', ')}` : 'Strong password ✓') : 'At least 8 characters, an uppercase letter and a number.'}>
              <PasswordInput required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field label="Confirm new password">
              <PasswordInput required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
            <Button type="submit" size="lg" className="w-full" loading={busy} disabled={code.length !== 6}>Reset password</Button>
            <div className="flex justify-between text-sm">
              <button type="button" className="cursor-pointer text-muted hover:text-fg" onClick={() => setStep('email')}>Change email</button>
              <button type="button" className="cursor-pointer text-brand disabled:cursor-default disabled:text-muted" disabled={cooldown > 0 || busy} onClick={send}>
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
              </button>
            </div>
          </motion.form>
        )}

        {step === 'done' && (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto size-12 text-ok" />
            <p className="text-fg">Your password has been reset. You've been signed out everywhere else.</p>
            <Button size="lg" className="w-full" onClick={onBack}>Sign in</Button>
          </motion.div>
        )}
      </AnimatePresence>
      {step !== 'done' && (
        <button type="button" onClick={onBack} className="mt-5 flex w-full cursor-pointer items-center justify-center gap-1 text-sm text-muted hover:text-fg">
          <ArrowLeft className="size-4" /> Back to sign in
        </button>
      )}
    </div>
  );
}
