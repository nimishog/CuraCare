import { Navigate, Route, Routes } from 'react-router-dom';
import { useSession } from '@curacare/sdk';
import { Spinner } from '@curacare/ui';
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Portal from './pages/Portal.jsx';

export default function App() {
  const session = useSession('PATIENT');

  const protectedRoute = (element) => {
    if (session.status === 'loading') return <Spinner className="min-h-screen" label="Loading…" />;
    return session.status === 'signed-in' ? element : <Navigate to="/login" replace />;
  };

  return (
    <Routes>
      <Route path="/" element={<Landing signedIn={session.status === 'signed-in'} />} />
      <Route
        path="/login"
        element={session.status === 'signed-in' ? <Navigate to="/app" replace /> : <Login sessionError={session.error} />}
      />
      <Route path="/app/*" element={protectedRoute(<Portal user={session.user} />)} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
