import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, ArrowRight, Mail, ShieldCheck } from 'lucide-react';
import { api, signInWithToken, LANGUAGES } from '@curacare/sdk';
import { Alert, AuthLayout, Button, Field, Input, OtpInput, Select } from '@curacare/ui';

const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const slide = {
  initial: { opacity: 0, x: 24 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -24 },
  transition: { duration: 0.25 },
};

export default function Login({ sessionError }) {
  const navigate = useNavigate();
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState('');
  const [profile, setProfile] = useState({ fullName: '', dateOfBirth: '', bloodType: '' });
  const [language, setLanguage] = useState(() => localStorage.getItem('cc-lang') || 'en');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(sessionError || '');
  const [info, setInfo] = useState('');

  useEffect(() => {
    localStorage.setItem('cc-lang', language);
  }, [language]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await fn();
    } catch (err) {
      const wait = err.body?.details?.cooldownRemaining;
      if (wait) setCooldown(wait);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (e) => {
    e?.preventDefault();
    run(async () => {
      try {
        await api('/api/auth/patient/send-otp', { method: 'POST', body: { email }, auth: false });
        setCooldown(60);
      } catch (err) {
        // A code was sent moments ago: continue to the code screen and show
        // how long until another one can be requested.
        const wait = err.status === 429 && err.body?.details?.cooldownRemaining;
        if (!wait) throw err;
        setCooldown(wait);
        setInfo('We already sent you a code recently. Use that code, or request a new one when the timer ends.');
      }
      setStep('code');
    });
  };

  const verify = (value = code) =>
    run(async () => {
      const data = await api('/api/auth/patient/verify-otp', { method: 'POST', body: { email, otpCode: value }, auth: false });
      if (data.needsRegistration) {
        setTicket(data.registrationToken);
        setStep('register');
        return;
      }
      await signInWithToken(data.token);
      navigate('/app', { replace: true });
    }).finally(() => setCode(''));

  const register = (e) => {
    e.preventDefault();
    run(async () => {
      const data = await api('/api/auth/patient/register', {
        method: 'POST',
        auth: false,
        body: {
          registrationToken: ticket,
          fullName: profile.fullName.trim(),
          dateOfBirth: profile.dateOfBirth,
          ...(profile.bloodType ? { bloodType: profile.bloodType } : {}),
        },
      });
      await signInWithToken(data.token);
      navigate('/app', { replace: true });
    });
  };

  const titles = {
    email: ['Welcome to CuraCare', 'Sign in or create your account with just your email.'],
    code: ['Check your email', `Enter the 6-digit code we sent to ${email}. It can take a minute; check spam too.`],
    register: ['A few details', 'This helps your doctor. You only do this once.'],
  };

  return (
    <AuthLayout
      title={titles[step][0]}
      subtitle={titles[step][1]}
      footer={
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="size-4 text-brand" /> Passwordless sign-in. We never store passwords.
        </span>
      }
    >
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      {info && !error && <Alert className="mb-4">{info}</Alert>}

      <AnimatePresence mode="wait">
        {step === 'email' && (
          <motion.form key="email" {...slide} onSubmit={sendCode} className="space-y-4">
            <Field label="Email address">
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
                <Input type="email" required autoFocus autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="pl-10" />
              </div>
            </Field>
            <Field label="Preferred language" hint="Your check-in questions will be in this language.">
              <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>{l.native} ({l.label})</option>
                ))}
              </Select>
            </Field>
            <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!/^\S+@\S+\.\S+$/.test(email)}>
              Send code <ArrowRight className="size-4" />
            </Button>
            <p className="text-center text-sm text-muted"><Link to="/" className="hover:text-fg">← Back to home</Link></p>
          </motion.form>
        )}

        {step === 'code' && (
          <motion.div key="code" {...slide} className="space-y-5">
            <OtpInput value={code} disabled={busy} onChange={(v) => { setCode(v); if (v.length === 6) verify(v); }} />
            <Button size="lg" className="w-full" loading={busy} disabled={code.length !== 6} onClick={() => verify()}>
              Verify & continue
            </Button>
            <div className="flex items-center justify-between text-sm">
              <button className="flex cursor-pointer items-center gap-1 text-muted hover:text-fg" onClick={() => { setStep('email'); setError(''); setInfo(''); }}>
                <ArrowLeft className="size-4" /> Change email
              </button>
              <button className="cursor-pointer text-brand disabled:cursor-default disabled:text-muted" disabled={cooldown > 0 || busy} onClick={sendCode}>
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
              </button>
            </div>
          </motion.div>
        )}

        {step === 'register' && (
          <motion.form key="register" {...slide} onSubmit={register} className="space-y-4">
            <Field label="Full name">
              <Input required autoFocus autoComplete="name" value={profile.fullName} onChange={(e) => setProfile({ ...profile, fullName: e.target.value })} />
            </Field>
            <Field label="Date of birth">
              <Input required type="date" max={new Date().toISOString().slice(0, 10)} value={profile.dateOfBirth} onChange={(e) => setProfile({ ...profile, dateOfBirth: e.target.value })} />
            </Field>
            <Field label="Blood group" hint="Optional">
              <Select value={profile.bloodType} onChange={(e) => setProfile({ ...profile, bloodType: e.target.value })}>
                <option value="">I don't know</option>
                {BLOOD_TYPES.map((b) => <option key={b}>{b}</option>)}
              </Select>
            </Field>
            <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!profile.fullName.trim() || !profile.dateOfBirth}>
              Create my account
            </Button>
          </motion.form>
        )}
      </AnimatePresence>
    </AuthLayout>
  );
}
