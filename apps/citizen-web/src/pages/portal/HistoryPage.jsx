import { ClipboardList, FileHeart } from 'lucide-react';
import { Alert, Card, CardHeader, PageHeader, RecordTimeline, Spinner, StatusBadge, formatDate } from '@curacare/ui';

export default function HistoryPage({ history, error }) {
  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!history) return <Spinner className="py-24" label="Loading…" />;

  return (
    <>
      <PageHeader title="My medical history" subtitle="Every visit, diagnosis and prescription, across hospitals." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader icon={FileHeart} title="Visits" subtitle={`${history.records.length} recorded`} />
          <RecordTimeline records={history.records} emptyText="No visits recorded yet. They appear after your consultation." />
        </Card>
        <Card className="h-fit">
          <CardHeader icon={ClipboardList} title="Check-ins" subtitle="Questionnaires you completed" />
          <div className="-mr-2 max-h-[70vh] space-y-3 overflow-y-auto pr-2">
            {history.sessions.length === 0 && <p className="text-sm text-muted">None yet.</p>}
            {history.sessions.map((s) => (
              <div key={s.id} className="rounded-xl border border-line p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-fg">{formatDate(s.createdAt)}</span>
                  <StatusBadge status={s.status} />
                </div>
                {s.chiefComplaint && <p className="mt-1.5 text-sm text-fg">{s.chiefComplaint}</p>}
                <p className="mt-1 text-xs text-muted">
                  {[s.hospital?.name, s.department?.name, s.doctor && `Dr. ${s.doctor.fullName}`].filter(Boolean).join(' · ')}
                </p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
