import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Building2, CheckCircle2, ClipboardList, FileHeart, Hourglass, Stethoscope, Users } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Card, ColumnChart, PageHeader, RankedBars, Spinner, StatCard } from '@curacare/ui';


const dayLabel = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

export default function Overview() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/api/admin/analytics/overview').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Spinner className="py-24" label="Loading analytics…" />;
  const t = data.totals;
  const s = data.sessionsByStatus;

  return (
    <>
      <PageHeader title="Regional health analytics" subtitle="Aggregated across all facilities. No individual patient data is shown." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={Users} label="Registered patients" value={t.patients} />
        <StatCard icon={Stethoscope} label="Active doctors" value={t.doctors} hint={t.pendingDoctors ? `${t.pendingDoctors} awaiting approval` : undefined} tone="ok" onClick={() => navigate(t.pendingDoctors ? '/doctors?status=pending' : '/doctors?status=active')} />
        <StatCard icon={Building2} label="Facilities" value={t.hospitals} onClick={() => navigate('/facilities')} />
        <StatCard icon={FileHeart} label="Medical records" value={t.records} />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={Hourglass} label="Check-ins in progress" value={s.PENDING ?? 0} tone="warn" />
        <StatCard icon={ClipboardList} label="Awaiting review" value={s.COMPLETED ?? 0} hint="Queue per hospital" onClick={() => navigate('/facilities')} />
        <StatCard icon={AlertTriangle} label="Open emergencies" value={t.openEmergencies} tone="danger" hint={`${t.emergencies} total · by hospital`} onClick={() => navigate('/facilities')} />
        <StatCard icon={CheckCircle2} label="Reviewed" value={s.VERIFIED ?? 0} tone="ok" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <ColumnChart title="Check-ins per day" subtitle="Last 14 days" data={data.daily} valueKey="sessions" valueLabel="Check-ins" formatX={dayLabel} />
        <ColumnChart title="Emergencies per day" subtitle="Last 14 days" data={data.daily} valueKey="emergencies" valueLabel="Emergencies" formatX={dayLabel} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <RankedBars title="Demand by specialty" subtitle="AI-suggested specialty for completed check-ins" data={data.topSpecialties} labelKey="specialty" valueKey="count" />
        <Card>
          <h3 className="font-semibold text-fg">Privacy</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Admin access is read-only for clinical data and limited to aggregates. Row-level security in PostgreSQL
            prevents the admin role from modifying patient records, and patients can only ever read their own rows.
          </p>
        </Card>
      </div>
    </>
  );
}
