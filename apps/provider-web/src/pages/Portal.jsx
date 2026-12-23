import { useState } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { BellRing, ClipboardList, Users, X } from 'lucide-react';
import { signOut, useRealtime } from '@curacare/sdk';
import { AppShell, Button } from '@curacare/ui';
import Queue from './Queue.jsx';
import Patients from './Patients.jsx';
import PatientDetail from './PatientDetail.jsx';

export default function Portal({ user }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [banner, setBanner] = useState(null);
  const [tick, setTick] = useState(0); // bump to refresh the queue
  const [live, setLive] = useState(false);
  const [focusSession, setFocusSession] = useState(null);

  useRealtime((event, data) => {
    if (event === 'connected') return setLive(true);
    if (event === 'disconnected') return setLive(false);
    if (event === 'emergency_alert' || event === 'emergency_escalated') {
      // An unassigned emergency's check-in isn't the doctor's to open yet: "Open"
      // takes them to the queue, where they can respond to it.
      setBanner({
        tone: 'danger',
        text: `${event === 'emergency_escalated' ? 'Unanswered emergency' : 'Emergency'} at your hospital: ${data.flaggedReason}`,
        sessionId: data.doctorId ? data.sessionId : null,
        toQueue: true,
      });
    } else if (event === 'session_ready') {
      setBanner({ tone: 'info', text: 'A new patient finished check-in and is ready for review.', sessionId: data.sessionId });
    }
    setTick((t) => t + 1);
  });

  const current = pathname.startsWith('/patients') ? 'patients' : 'queue';
  const bannerEl = (
    <AnimatePresence>
      {banner && (
        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
          <div className={`flex items-center gap-3 px-6 py-3 text-sm font-medium ${banner.tone === 'danger' ? 'bg-danger text-white' : 'bg-brand text-on-brand'}`}>
            <BellRing className="size-4 shrink-0" />
            <span className="flex-1">{banner.text}</span>
            {(banner.sessionId || banner.toQueue) && (
              <Button size="sm" variant="secondary" onClick={() => { if (banner.sessionId) setFocusSession(banner.sessionId); navigate('/'); setBanner(null); }}>Open</Button>
            )}
            <button className="cursor-pointer" onClick={() => setBanner(null)} aria-label="Dismiss"><X className="size-4" /></button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <AppShell
      portal="Provider"
      nav={[
        { id: 'queue', label: 'Review queue', icon: ClipboardList },
        { id: 'patients', label: 'Patients', icon: Users },
      ]}
      current={current}
      onNavigate={(id) => navigate(id === 'queue' ? '/' : '/patients')}
      user={user}
      onSignOut={signOut}
      banner={bannerEl}
    >
      <Routes>
        <Route index element={<Queue user={user} tick={tick} live={live} focusSession={focusSession} />} />
        <Route path="patients" element={<Patients />} />
        <Route path="patients/:id" element={<PatientDetail user={user} />} />
      </Routes>
    </AppShell>
  );
}
