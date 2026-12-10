import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Bot, CalendarCheck, ClipboardPlus, FileHeart, HeartPulse, History } from 'lucide-react';
import {
  Alert, Badge, Button, Card, CardHeader, EmptyState, PageHeader, Spinner, StatCard, StatusBadge, ageFrom, formatDate,
} from '@curacare/ui';

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export default function Overview({ user, history, error }) {
  const navigate = useNavigate();
  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!history) return <Spinner className="py-24" label="Loading your records…" />;

  const { profile, records, sessions } = history;
  const active = sessions.filter((s) => s.status === 'PENDING' || s.status === 'COMPLETED' || s.status === 'ESCALATED');

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${user.fullName.split(' ')[0]}`}
        subtitle={`Patient ID ${profile.patientId} · ${ageFrom(profile.dateOfBirth)} years${profile.bloodType ? ` · Blood group ${profile.bloodType}` : ''}`}
        actions={<Button icon={ClipboardPlus} onClick={() => navigate('/app/check-in')}>Start a check-in</Button>}
      />

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <StatCard icon={FileHeart} label="Recorded visits" value={records.length} onClick={() => navigate('/app/history')} />
        <StatCard icon={CalendarCheck} label="Last visit" value={records[0] ? formatDate(records[0].visitDate, { day: 'numeric', month: 'short' }) : '—'} tone="ok" onClick={() => navigate('/app/history')} />
        <StatCard icon={HeartPulse} label="Active check-ins" value={active.length} tone={active.some((s) => s.status === 'ESCALATED') ? 'danger' : 'warn'} onClick={() => navigate('/app/check-in')} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader icon={History} title="Recent visits" action={<Button size="sm" variant="ghost" onClick={() => navigate('/app/history')}>View all</Button>} />
          {records.length === 0 ? (
            <EmptyState icon={FileHeart} title="No visits yet">Your visits will appear here after a doctor reviews your check-in.</EmptyState>
          ) : (
            <div className="space-y-2">
              {records.slice(0, 4).map((r, i) => (
                <motion.div key={r.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
                  className="flex items-center justify-between gap-3 rounded-xl bg-surface-2/60 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-fg">{r.diagnosis}</p>
                    <p className="text-sm text-muted">{r.doctor ? `Dr. ${r.doctor.fullName}` : ''}{r.hospital ? ` · ${r.hospital.name}` : ''}</p>
                  </div>
                  <span className="shrink-0 text-sm text-muted">{formatDate(r.visitDate)}</span>
                </motion.div>
              ))}
            </div>
          )}
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <Card className="relative overflow-hidden">
            <div className="pointer-events-none absolute -top-10 -right-10 size-40 rounded-full bg-accent/20 blur-2xl" />
            <CardHeader icon={Bot} title="Ask about your health records" subtitle="Answers come only from your own records." />
            <Button variant="outline" className="w-full" onClick={() => navigate('/app/assistant')}>Open assistant</Button>
          </Card>
          <Card>
            <CardHeader icon={ClipboardPlus} title="Check-ins" />
            {sessions.length === 0 ? (
              <p className="text-sm text-muted">No check-ins yet.</p>
            ) : (
              <div className="space-y-2">
                {sessions.slice(0, 4).map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate text-fg">{s.chiefComplaint || s.hospital?.name || 'Check-in'}</span>
                    <StatusBadge status={s.status} />
                  </div>
                ))}
              </div>
            )}
            {active.some((s) => s.doctor) && (
              <p className="mt-3 text-xs text-muted">
                Assigned to <Badge tone="brand">Dr. {active.find((s) => s.doctor).doctor.fullName}</Badge>
              </p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
