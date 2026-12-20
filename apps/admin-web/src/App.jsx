import { useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Activity, BarChart3, Building2, Eye, LogIn, ShieldCheck, UserCheck } from 'lucide-react';
import { friendlyAuthError, requestPasswordReset, resetPassword, signInWithPassword, signOut, useSession } from '@curacare/sdk';
import { Alert, AppShell, AuthLayout, Button, DEMO_ACCOUNTS, DemoAccountHint, Field, ForgotPasswordFlow, Input, PasswordInput, Spinner } from '@curacare/ui';
import Overview from './pages/Overview.jsx';
import Facilities from './pages/Facilities.jsx';
import Doctors from './pages/Doctors.jsx';
import System from './pages/System.jsx';
import Admins from './pages/Admins.jsx';
import RequestAccess from './pages/RequestAccess.jsx';

function Login({ sessionError }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(sessionError || '');
  const [forgot, setForgot] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signInWithPassword(email, password, 'ADMIN');
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };
  if (forgot) {
    return (
      <AuthLayout portal="Admin" title="Reset your password" subtitle="We'll email you a code to set a new password.">
        <ForgotPasswordFlow requestCode={requestPasswordReset} resetPassword={resetPassword} onBack={() => setForgot(false)} initialEmail={email} />
      </AuthLayout>
    );
  }
  return (
    <AuthLayout portal="Admin" title="Administration" subtitle="Regional analytics and facility management." footer={<>Need admin access? <Link to="/request-access" className="font-medium text-brand">Request it</Link></>}>
      <DemoAccountHint account={DEMO_ACCOUNTS.admin} onUse={(demo) => { setEmail(demo.email); setPassword(demo.password); setError(''); }} />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><Input type="email" required autoFocus autoComplete="email" placeholder={DEMO_ACCOUNTS.admin.email} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><PasswordInput required autoComplete="current-password" placeholder={DEMO_ACCOUNTS.admin.password} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <div className="-mt-1 text-right"><button type="button" onClick={() => setForgot(true)} className="cursor-pointer text-sm text-brand hover:underline">Forgot password?</button></div>
        <Button type="submit" size="lg" className="w-full" loading={busy} icon={LogIn}>Sign in</Button>
      </form>
    </AuthLayout>
  );
}

const NAV = [
  { id: '', label: 'Analytics', icon: BarChart3 },
  { id: 'facilities', label: 'Facilities', icon: Building2 },
  { id: 'doctors', label: 'Doctors', icon: UserCheck },
  { id: 'admins', label: 'Admins', icon: ShieldCheck },
  { id: 'system', label: 'System', icon: Activity },
];

function Portal({ user }) {
  const navigate = useNavigate();
  const current = useLocation().pathname.slice(1).split('/')[0];
  const readOnly = Boolean(user?.readOnly);
  return (
    <AppShell portal="Admin" nav={NAV} current={current} onNavigate={(id) => navigate(`/${id}`)} user={user} onSignOut={signOut}>
      {readOnly && (
        <Alert icon={Eye} className="mb-6">
          Read-only demo account: explore every page; creating, approving and editing are turned off.
        </Alert>
      )}
      <Routes>
        <Route index element={<Overview />} />
        <Route path="facilities" element={<Facilities readOnly={readOnly} />} />
        <Route path="doctors" element={<Doctors readOnly={readOnly} />} />
        <Route path="admins" element={<Admins readOnly={readOnly} />} />
        <Route path="system" element={<System />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  const session = useSession('ADMIN');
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
