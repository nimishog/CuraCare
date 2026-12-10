import { useCallback, useEffect, useState } from 'react';
import { api } from '@curacare/sdk';
import { Alert, Badge, Button, DataTable, PageHeader, formatDate } from '@curacare/ui';

export default function Doctors() {
  const [doctors, setDoctors] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(() => {
    api('/api/hospital/doctors').then((d) => setDoctors(d.doctors)).catch((e) => setMsg({ tone: 'danger', text: e.message }));
  }, []);
  useEffect(load, [load]);

  const act = async (d, kind) => {
    if (kind === 'remove' && !window.confirm(`Remove Dr. ${d.fullName} from this hospital? Their account and other hospitals are not affected.`)) return;
    setBusyId(d.id);
    try {
      const r = kind === 'approve'
        ? await api(`/api/hospital/doctors/${d.id}/approve`, { method: 'POST' })
        : await api(`/api/hospital/doctors/${d.id}`, { method: 'DELETE' });
      setMsg({ tone: 'ok', text: r.message ?? 'Done' });
      load();
    } catch (e) {
      setMsg({ tone: 'danger', text: e.message });
    } finally {
      setBusyId(null);
    }
  };

  const pending = doctors?.filter((d) => !d.isActive).length ?? 0;

  return (
    <>
      <PageHeader title="Doctors" subtitle={doctors ? `${doctors.length} doctor(s) at this hospital${pending ? ` · ${pending} awaiting approval` : ''}` : ''} />
      {msg && <Alert tone={msg.tone} className="mb-4">{msg.text}</Alert>}
      <DataTable
        rows={doctors ?? []}
        empty={doctors ? 'No doctors have joined this hospital yet.' : 'Loading…'}
        columns={[
          { key: 'fullName', header: 'Doctor', render: (d) => <div><p className="font-medium">Dr. {d.fullName}</p><p className="text-xs text-muted">{d.email}</p></div> },
          { key: 'doctorId', header: 'ID', render: (d) => <Badge>{d.doctorId}</Badge> },
          { key: 'departments', header: 'Departments', render: (d) => d.departments.map((x) => x.name).join(', ') || '—' },
          { key: 'load', header: 'Active patients', className: 'tabular-nums' },
          { key: 'status', header: 'Status', render: (d) => (d.isActive ? <Badge tone="ok">Active</Badge> : <Badge tone="warn">Awaiting approval</Badge>) },
          { key: 'joinedAt', header: 'Joined', render: (d) => formatDate(d.joinedAt) },
          {
            key: 'actions', header: '', className: 'text-right',
            render: (d) => (
              <div className="flex justify-end gap-2">
                {!d.isActive && <Button size="sm" loading={busyId === d.id} onClick={() => act(d, 'approve')}>Approve</Button>}
                <Button size="sm" variant="secondary" loading={busyId === d.id} onClick={() => act(d, 'remove')}>Remove</Button>
              </div>
            ),
          },
        ]}
      />
    </>
  );
}
