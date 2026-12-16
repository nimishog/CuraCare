import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, UserPlus, Users } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Badge, Button, Card, CardHeader, DataTable, Field, Input, PageHeader, ageFrom } from '@curacare/ui';

/** Adds a walk-in (e.g. at a private practice) after checking their patient ID and date of birth. */
function WalkInForm() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ patientId: '', dateOfBirth: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { patient } = await api('/api/provider/patients/walk-in', {
        method: 'POST',
        body: { patientId: form.patientId.trim().toUpperCase(), dateOfBirth: form.dateOfBirth },
      });
      navigate(`/patients/${patient.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mb-6">
      <CardHeader icon={UserPlus} title="Add a walk-in patient" subtitle="For a patient who hasn't checked in with you: ask for their patient ID and date of birth." />
      {error && <Alert tone="danger" className="mb-3">{error}</Alert>}
      <form onSubmit={submit} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <Field label="Patient ID"><Input required placeholder="P_100001" value={form.patientId} onChange={(e) => setForm({ ...form, patientId: e.target.value })} /></Field>
        <Field label="Date of birth"><Input required type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></Field>
        <Button type="submit" loading={busy} disabled={!form.patientId.trim() || !form.dateOfBirth}>Add patient</Button>
      </form>
    </Card>
  );
}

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
      <PageHeader title="My patients" subtitle="Patients who checked in with you or whom you've treated. Search by name, patient ID (P_100001) or email." />
      <WalkInForm />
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
        <p className="mt-4 flex items-center gap-2 text-sm text-muted"><Users className="size-4" /> Patients appear here once they check in with you, or after you add them as a walk-in.</p>
      )}
    </>
  );
}
