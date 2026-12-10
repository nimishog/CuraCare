import { Navigate, Route, Routes } from 'react-router-dom';
import { useSession } from '@curacare/sdk';
import { Spinner } from '@curacare/ui';
import { ForgotPasswordPage, LoginPage, RegisterPage } from './pages/Auth.jsx';
import Portal from './pages/Portal.jsx';

export default function App() {
  const session = useSession('DOCTOR');
  if (session.status === 'loading') return <Spinner className="min-h-screen" label="Loading…" />;
  const signedIn = session.status === 'signed-in';

  return (
    <Routes>
      <Route path="/login" element={signedIn ? <Navigate to="/" replace /> : <LoginPage sessionError={session.error} />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/*" element={signedIn ? <Portal user={session.user} /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}
