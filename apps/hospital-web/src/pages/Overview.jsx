import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, AlertTriangle, Building2, ClipboardList, FileHeart, Hourglass, Stethoscope, Timer, UserRoundX } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, ColumnChart, PageHeader, RankedBars, Spinner, StatCard } from '@curacare/ui';

const dayLabel = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

export default function Overview({ tick }) {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/api/hospital/overview').then(setData).catch((e) => setError(e.message));
  }, [tick]);

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Spinner className="py-24" label="Loading…" />;
  const t = data.totals;

  return (
    <>
      <PageHeader title={data.hospital.name} subtitle={`${data.hospital.address}, ${data.hospital.city} · Operations overview`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={AlertTriangle} label="Open emergencies" value={t.openEmergencies} tone="danger" onClick={() => navigate('/emergencies')} />
        <StatCard icon={ClipboardList} label="Waiting for review" value={t.queue} hint={t.unassigned ? `${t.unassigned} unassigned` : 'All assigned'} />
        <StatCard icon={Hourglass} label="Check-ins in progress" value={t.inProgress} tone="warn" />
        <StatCard icon={Timer} label="Avg. time to review (30d)" value={t.avgReviewMinutes === null ? '—' : `${t.avgReviewMinutes} min`} tone="ok" />
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={Stethoscope} label="Active doctors" value={t.doctors} tone="ok" onClick={() => navigate('/doctors')} />
        <StatCard icon={UserRoundX} label="Doctors awaiting approval" value={t.pendingDoctors} tone={t.pendingDoctors ? 'warn' : 'brand'} onClick={() => navigate('/doctors')} />
        <StatCard icon={Building2} label="Departments offered" value={t.departments} onClick={() => navigate('/departments')} />
        <StatCard icon={FileHeart} label="Visits (30 days)" value={t.visits30d} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <ColumnChart title="Check-ins per day" subtitle="This hospital, last 14 days" data={data.daily} valueKey="sessions" valueLabel="Check-ins" formatX={dayLabel} />
        <ColumnChart title="Emergencies per day" subtitle="This hospital, last 14 days" data={data.daily} valueKey="emergencies" valueLabel="Emergencies" formatX={dayLabel} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <RankedBars title="Demand by department" subtitle="Check-ins in the last 30 days" data={data.departmentDemand} labelKey="department" valueKey="count" />
        <Alert icon={Activity} className="h-fit">
          The hospital panel shows operational data for this hospital only. Patient identities are never shown here;
          clinical details stay with the treating doctors.
        </Alert>
      </div>
    </>
  );
}
