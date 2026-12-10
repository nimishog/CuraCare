import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Wifi, WifiOff } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Badge, DataTable, EmptyState, PageHeader, formatDateTime } from '@curacare/ui';

export default function Emergencies({ tick, live }) {
  const [alerts, setAlerts] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/api/hospital/emergencies').then((d) => setAlerts(d.alerts)).catch((e) => setError(e.message));
  }, [tick]);

  const open = alerts?.filter((a) => !a.resolved) ?? [];

  return (
    <>
      <PageHeader
        title="Emergencies"
        subtitle="Open alerts and the last 7 days at this hospital. Doctors respond from the provider portal."
        actions={<Badge tone={live ? 'ok' : 'neutral'}>{live ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />} {live ? 'Live' : 'Connecting…'}</Badge>}
      />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      {alerts && open.length === 0 && (
        <Alert tone="ok" icon={CheckCircle2} className="mb-4">No open emergencies right now.</Alert>
      )}
      {alerts && alerts.length === 0 ? (
        <EmptyState icon={AlertTriangle} title="No emergencies in the last 7 days" />
      ) : (
        <DataTable
          rows={alerts ?? []}
          empty="Loading…"
          columns={[
            { key: 'status', header: 'Status', render: (a) => (a.resolved ? <Badge tone="ok">Resolved</Badge> : a.escalatedAt ? <Badge tone="danger">Escalated</Badge> : <Badge tone="danger">Open</Badge>) },
            { key: 'flaggedReason', header: 'Reason', render: (a) => <span className="font-medium">{a.flaggedReason}</span> },
            { key: 'department', header: 'Department', render: (a) => a.session?.department?.name ?? '—' },
            { key: 'doctor', header: 'Doctor', render: (a) => (a.doctor ? `Dr. ${a.doctor.fullName}` : <span className="text-warn">Unassigned</span>) },
            { key: 'createdAt', header: 'Raised', render: (a) => formatDateTime(a.createdAt) },
            { key: 'action', header: 'Action taken', render: (a) => a.actionTaken ?? '—' },
          ]}
        />
      )}
    </>
  );
}
