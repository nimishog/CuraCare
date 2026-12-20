import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '@curacare/sdk';
import { Alert, Badge, Button, DataTable, PageHeader, cn, formatDate } from '@curacare/ui';

const FILTERS = ['pending', 'active', 'all'];

export default function Doctors({ readOnly = false }) {
  const [params, setParams] = useSearchParams();
  const filter = FILTERS.includes(params.get('status')) ? params.get('status') : 'pending';
  const setFilter = (f) => setParams({ status: f }, { replace: true });
  const [doctors, setDoctors] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  // Only the latest request may fill the table: switching filters quickly must
  // not let a slower, earlier response (another filter's list) land last.
  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    api(`/api/admin/doctors?status=${filter}&limit=100`)
      .then((d) => { if (request === latest.current) setDoctors(d.doctors); })
      .catch((e) => { if (request === latest.current) setError(e.message); });
  }, [filter]);
  useEffect(() => { setDoctors(null); load(); }, [load]); // "Loading…" while a new filter loads

  const setActive = async (d, isActive) => {
    setBusyId(d.id);
    try {
      await api(`/api/admin/doctors/${d.id}/status`, { method: 'PATCH', body: { isActive } });
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Doctors"
        subtitle="New provider accounts stay inactive until approved here."
        actions={
          <div className="flex rounded-xl border border-line bg-surface p-1">
            {FILTERS.map((f) => (
              <button key={f} onClick={() => setFilter(f)} className={cn('cursor-pointer rounded-lg px-3 py-1.5 text-sm capitalize', filter === f ? 'bg-surface-2 text-fg' : 'text-muted')}>{f}</button>
            ))}
          </div>
        }
      />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      <DataTable
        rows={doctors ?? []}
        empty={doctors ? 'No doctors in this list' : 'Loading…'}
        columns={[
          { key: 'fullName', header: 'Doctor', render: (d) => <div><p className="font-medium">{d.fullName}</p><p className="text-xs text-muted">{d.email}</p></div> },
          { key: 'doctorId', header: 'ID', render: (d) => <Badge>{d.doctorId}</Badge> },
          { key: 'specialization', header: 'Specialization' },
          { key: 'hospitals', header: 'Hospitals', render: (d) => d.hospitals.map((h) => h.hospital.name).join(', ') || '—' },
          { key: 'createdAt', header: 'Registered', render: (d) => formatDate(d.createdAt) },
          {
            key: 'actions', header: '', className: 'text-right',
            render: (d) => d.isActive
              ? <Button size="sm" variant="secondary" disabled={readOnly} loading={busyId === d.id} onClick={() => setActive(d, false)}>Deactivate</Button>
              : <Button size="sm" disabled={readOnly} loading={busyId === d.id} onClick={() => setActive(d, true)}>Approve</Button>,
          },
        ]}
      />
    </>
  );
}
