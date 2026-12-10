import { useCallback, useEffect, useState } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Bot, ClipboardPlus, History, LayoutDashboard } from 'lucide-react';
import { api, signOut, useRealtime } from '@curacare/sdk';
import { AppShell } from '@curacare/ui';
import Overview from './portal/Overview.jsx';
import HistoryPage from './portal/HistoryPage.jsx';
import CheckIn from './portal/CheckIn.jsx';
import Assistant from './portal/Assistant.jsx';

const NAV = [
  { id: '', label: 'Overview', icon: LayoutDashboard },
  { id: 'history', label: 'My history', icon: History },
  { id: 'check-in', label: 'Check in', icon: ClipboardPlus },
  { id: 'assistant', label: 'Ask my records', icon: Bot },
];

export default function Portal({ user }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const current = pathname.replace(/^\/app\/?/, '').split('/')[0];
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api('/api/citizen/history').then(setHistory).catch((err) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  // A doctor added a visit or finished reviewing: refresh the timeline.
  useRealtime((event) => {
    if (event === 'record_added') load();
  });

  return (
    <AppShell
      portal="Citizen"
      nav={NAV}
      current={current}
      onNavigate={(id) => navigate(`/app/${id}`)}
      user={user}
      onSignOut={async () => {
        await signOut();
        navigate('/');
      }}
    >
      <Routes>
        <Route index element={<Overview user={user} history={history} error={error} />} />
        <Route path="history" element={<HistoryPage history={history} error={error} />} />
        <Route path="check-in" element={<CheckIn onFinished={load} />} />
        <Route path="assistant" element={<Assistant />} />
      </Routes>
    </AppShell>
  );
}
