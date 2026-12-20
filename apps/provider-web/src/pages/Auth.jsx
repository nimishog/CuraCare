import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, LogIn } from 'lucide-react';
import { api, friendlyAuthError, requestPasswordReset, resetPassword, signInWithPassword } from '@curacare/sdk';
import { Alert, AuthLayout, DEMO_ACCOUNTS, DemoAccountHint, Button, Field, ForgotPasswordFlow, Input, PasswordInput, OtpInput, Select } from '@curacare/ui';

export function LoginPage({ sessionError }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(sessionError || '');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signInWithPassword(email, password, 'DOCTOR'); // session hook redirects
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      portal="Provider"
      title="Welcome back, doctor"
      subtitle="Sign in to your review queue."
      footer={<>New to CuraCare? <Link to="/register" className="font-medium text-brand">Create a provider account</Link></>}
    >
      <DemoAccountHint account={DEMO_ACCOUNTS.doctor} onUse={(demo) => { setEmail(demo.email); setPassword(demo.password); setError(''); }} />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><Input type="email" required autoFocus autoComplete="email" placeholder={DEMO_ACCOUNTS.doctor.email} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><PasswordInput required autoComplete="current-password" placeholder={DEMO_ACCOUNTS.doctor.password} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <div className="-mt-1 text-right"><Link to="/forgot-password" className="text-sm text-brand hover:underline">Forgot password?</Link></div>
        <Button type="submit" size="lg" className="w-full" loading={busy} icon={LogIn}>Sign in</Button>
      </form>
    </AuthLayout>
  );
}

const PASSWORD_RULES = [
  [(p) => p.length >= 8, '8+ characters'],
  [(p) => /[A-Z]/.test(p), 'an uppercase letter'],
  [(p) => /[0-9]/.test(p), 'a number'],
];

export function RegisterPage() {
  const [step, setStep] = useState('form');
  const [hospitals, setHospitals] = useState([]);
  const [form, setForm] = useState({ fullName: '', email: '', specialization: '', hospitalId: '', departmentId: '', password: '', confirm: '' });
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/catalog/hospitals', { auth: false }).then((d) => setHospitals(d.hospitals)).catch(() => setError('Could not load hospitals.'));
  }, []);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value, ...(key === 'hospitalId' ? { departmentId: '' } : {}) });
  const departments = hospitals.find((h) => h.id === form.hospitalId)?.departments ?? [];
  const missingRules = PASSWORD_RULES.filter(([ok]) => !ok(form.password)).map(([, m]) => m);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const sendCode = (e) => {
    e.preventDefault();
    if (missingRules.length) return setError(`Password needs ${missingRules.join(', ')}.`);
    if (form.password !== form.confirm) return setError('Passwords do not match.');
    run(async () => {
      try {
        await api('/api/auth/doctor/send-registration-otp', { method: 'POST', body: { email: form.email }, auth: false });
      } catch (err) {
        if (!(err.status === 429 && err.body?.details?.cooldownRemaining)) throw err;
      }
      setStep('code');
    });
  };

  const register = (otpCode = code) =>
    run(async () => {
      const data = await api('/api/auth/doctor/register', {
        method: 'POST',
        auth: false,
        body: {
          email: form.email,
          otpCode,
          fullName: form.fullName.trim(),
          password: form.password,
          specialization: form.specialization.trim(),
          hospitalIds: [form.hospitalId],
          departmentIds: form.departmentId ? [form.departmentId] : [],
        },
      });
      setResult(data);
      setStep('done');
    });

  return (
    <AuthLayout
      portal="Provider"
      title={{ form: 'Join CuraCare', code: 'Verify your email', done: 'You are registered' }[step]}
      subtitle={{ form: 'Create your provider account.', code: `Enter the code sent to ${form.email}.`, done: '' }[step]}
      footer={step !== 'done' && <>Already registered? <Link to="/login" className="font-medium text-brand">Sign in</Link></>}
    >
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      <AnimatePresence mode="wait">
        {step === 'form' && (
          <motion.form key="form" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onSubmit={sendCode} className="space-y-3.5">
            <Field label="Full name"><Input required value={form.fullName} onChange={set('fullName')} /></Field>
            <Field label="Work email"><Input type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></Field>
            <Field label="Specialization"><Input required placeholder="e.g. General Physician" value={form.specialization} onChange={set('specialization')} /></Field>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label="Hospital">
                <Select required value={form.hospitalId} onChange={set('hospitalId')}>
                  <option value="">Select</option>
                  {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </Select>
              </Field>
              <Field label="Department">
                <Select required value={form.departmentId} disabled={!form.hospitalId} onChange={set('departmentId')}>
                  <option value="">Select</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Password" hint={missingRules.length ? `Needs ${missingRules.join(', ')}` : 'Strong password ✓'}>
              <PasswordInput required autoComplete="new-password" value={form.password} onChange={set('password')} />
            </Field>
            <Field label="Confirm password"><PasswordInput required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} /></Field>
            <Button type="submit" size="lg" className="w-full" loading={busy}>Send verification code</Button>
          </motion.form>
        )}
        {step === 'code' && (
          <motion.div key="code" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-5">
            <OtpInput value={code} disabled={busy} onChange={(v) => { setCode(v); if (v.length === 6) register(v); }} />
            <Button size="lg" className="w-full" loading={busy} disabled={code.length !== 6} onClick={() => register()}>Create account</Button>
            <button className="w-full cursor-pointer text-sm text-muted hover:text-fg" onClick={() => setStep('form')}>← Edit details</button>
          </motion.div>
        )}
        {step === 'done' && (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto size-12 text-ok" />
            <p className="text-fg">Your provider ID is <strong>{result?.D_ID}</strong>.</p>
            {result?.pendingApproval && <Alert tone="warn">An administrator must approve your account before you can sign in.</Alert>}
            <Link to="/login"><Button size="lg" className="w-full">Go to sign in</Button></Link>
          </motion.div>
        )}
      </AnimatePresence>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  return (
    <AuthLayout portal="Provider" title="Reset your password" subtitle="We'll email you a code to set a new password.">
      <ForgotPasswordFlow requestCode={requestPasswordReset} resetPassword={resetPassword} onBack={() => navigate('/login')} />
    </AuthLayout>
  );
}
