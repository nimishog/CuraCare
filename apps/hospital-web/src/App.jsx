import { useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { BellRing, Building2, LayoutDashboard, LogIn, Siren, Stethoscope, X } from 'lucide-react';
import { friendlyAuthError, requestPasswordReset, resetPassword, signInWithPassword, signOut, useRealtime, useSession } from '@curacare/sdk';
import { Alert, AppShell, AuthLayout, DEMO_ACCOUNTS, DemoAccountHint, Button, Field, ForgotPasswordFlow, Input, PasswordInput, Spinner } from '@curacare/ui';
import Overview from './pages/Overview.jsx';
import Emergencies from './pages/Emergencies.jsx';
import Doctors from './pages/Doctors.jsx';
import Departments from './pages/Departments.jsx';
import RequestAccess from './pages/RequestAccess.jsx';

function Login({ sessionError }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(sessionError || '');
  const [forgot, setForgot] = useState(false);

  if (forgot) {
    return (
      <AuthLayout portal="Hospital" title="Set or reset your password" subtitle="New hospital admins: use this to set your first password.">
        <ForgotPasswordFlow requestCode={requestPasswordReset} resetPassword={resetPassword} onBack={() => setForgot(false)} initialEmail={email} />
      </AuthLayout>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signInWithPassword(email, password, 'HOSPITAL_ADMIN');
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      portal="Hospital"
      title="Hospital panel"
      subtitle="Run your hospital's outpatient operations."
      footer={<>New here? <Link to="/request-access" className="font-medium text-brand">Request hospital admin access</Link>. Approved, or added by a CuraCare admin? Use “Forgot password?” to set your password.</>}
    >
      <DemoAccountHint account={DEMO_ACCOUNTS.hospital} onUse={(demo) => { setEmail(demo.email); setPassword(demo.password); setError(''); }} />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><Input type="email" required autoFocus autoComplete="email" placeholder={DEMO_ACCOUNTS.hospital.email} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><PasswordInput required autoComplete="current-password" placeholder={DEMO_ACCOUNTS.hospital.password} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <div className="-mt-1 text-right"><button type="button" onClick={() => setForgot(true)} className="cursor-pointer text-sm text-brand hover:underline">Forgot password?</button></div>
        <Button type="submit" size="lg" className="w-full" loading={busy} icon={LogIn}>Sign in</Button>
      </form>
    </AuthLayout>
  );
}

const NAV = [
  { id: '', label: 'Overview', icon: LayoutDashboard },
  { id: 'emergencies', label: 'Emergencies', icon: Siren },
  { id: 'doctors', label: 'Doctors', icon: Stethoscope },
  { id: 'departments', label: 'Departments', icon: Building2 },
];

function Portal({ user }) {
  const navigate = useNavigate();
  const current = useLocation().pathname.slice(1).split('/')[0];
  const [banner, setBanner] = useState(null);
  const [tick, setTick] = useState(0);
  const [live, setLive] = useState(false);

  // Hospital admins are subscribed to their hospital's room: emergencies arrive live.
  useRealtime((event, data) => {
    if (event === 'connected') return setLive(true);
    if (event === 'disconnected') return setLive(false);
    if (event === 'emergency_alert' || event === 'emergency_escalated') {
      setBanner(`${event === 'emergency_escalated' ? 'Escalated emergency' : 'New emergency'}: ${data.flaggedReason}`);
    }
    setTick((t) => t + 1);
  });

  const nav = NAV.map((n) => (n.id === 'emergencies' && banner ? { ...n, badge: '!' } : n));

  return (
    <AppShell
      portal="Hospital"
      nav={nav}
      current={current}
      onNavigate={(id) => navigate(`/${id}`)}
      user={{ ...user, loginId: user.hospital?.name }}
      onSignOut={signOut}
      banner={
        <AnimatePresence>
          {banner && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <div className="flex items-center gap-3 bg-danger px-6 py-3 text-sm font-medium text-white">
                <BellRing className="size-4" /> <span className="flex-1">{banner}</span>
                <Button size="sm" variant="secondary" onClick={() => { navigate('/emergencies'); setBanner(null); }}>View</Button>
                <button className="cursor-pointer" aria-label="Dismiss" onClick={() => setBanner(null)}><X className="size-4" /></button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      }
    >
      <Routes>
        <Route index element={<Overview user={user} tick={tick} />} />
        <Route path="emergencies" element={<Emergencies tick={tick} live={live} />} />
        <Route path="doctors" element={<Doctors />} />
        <Route path="departments" element={<Departments />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  const session = useSession('HOSPITAL_ADMIN');
  if (session.status === 'loading') return <Spinner className="min-h-screen" label="Loading…" />;
  if (session.status !== 'signed-in') {
    return (
      <Routes>
        <Route path="request-access" element={<RequestAccess />} />
        <Route path="*" element={<Login sessionError={session.error} />} />
      </Routes>
    );
  }
  return <Portal user={session.user} />;
}
