import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Users } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Badge, DataTable, Input, PageHeader, ageFrom } from '@curacare/ui';

export default function Patients() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [patients, setPatients] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const t = setTimeout(() => {
      api(`/api/provider/patients${q ? `?q=${encodeURIComponent(q)}` : ''}`, { signal: controller.signal })
        .then((d) => setPatients(d.patients))
        .catch((err) => err.name !== 'AbortError' && setError(err.message));
    }, 250);
    return () => { clearTimeout(t); controller.abort(); };
  }, [q]);

  return (
    <>
      <PageHeader title="Patients" subtitle="Search by name, patient ID (P_100001) or email." />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      <div className="relative mb-4 max-w-md">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
        <Input autoFocus placeholder="Search patients…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
      </div>
      <DataTable
        rows={patients ?? []}
        empty={patients ? 'No patients found' : 'Loading…'}
        onRowClick={(p) => navigate(`/patients/${p.id}`)}
        columns={[
          { key: 'fullName', header: 'Name', render: (p) => <span className="font-medium">{p.fullName}</span> },
          { key: 'patientId', header: 'Patient ID', render: (p) => <Badge>{p.patientId}</Badge> },
          { key: 'age', header: 'Age', render: (p) => ageFrom(p.dateOfBirth) },
          { key: 'bloodType', header: 'Blood', render: (p) => p.bloodType || '—' },
          { key: 'records', header: 'Visits', render: (p) => p._count.records, className: 'text-right' },
        ]}
      />
      {patients?.length === 0 && !q && (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted"><Users className="size-4" /> Patients appear here after their first check-in.</p>
      )}
    </>
  );
}
