import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Bot, FilePlus2, History, Plus, Trash2 } from 'lucide-react';
import { api } from '@curacare/sdk';
import {
  Alert, Button, Card, CardHeader, ChatPanel, Field, Input, PatientCard, RecordTimeline, Select, Spinner, Textarea,
} from '@curacare/ui';

const EMPTY_ROW = { medicine: '', dosage: '', timing: '' };
const EMPTY_FORM = { hospitalId: '', diagnosis: '', treatment: '', notes: '', prescription: [{ ...EMPTY_ROW }] };

export default function PatientDetail({ user }) {
  const { id } = useParams();
  const [patient, setPatient] = useState(null);
  // 'full': under this doctor's care. 'queue': only visible through a check-in
  // waiting in their queue or an emergency at their hospital (no history).
  const [access, setAccess] = useState('full');
  const [hospitals, setHospitals] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const load = useCallback(() => api(`/api/provider/patients/${id}`).then((d) => {
    setPatient(d.patient);
    setAccess(d.access ?? 'full');
  }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api('/api/auth/me').then(({ user: me }) => {
      setHospitals(me.hospitals ?? []);
      if (me.hospitals?.length === 1) setForm((f) => ({ ...f, hospitalId: me.hospitals[0].id }));
    }).catch(() => {});
  }, []);

  const setRow = (i, k, v) => setForm((f) => ({ ...f, prescription: f.prescription.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/provider/patients/${id}/records`, {
        method: 'POST',
        body: {
          diagnosis: form.diagnosis.trim(),
          ...(form.hospitalId && { hospitalId: form.hospitalId }),
          ...(form.treatment.trim() && { treatment: form.treatment.trim() }),
          ...(form.notes.trim() && { notes: form.notes.trim() }),
          prescription: form.prescription.filter((p) => p.medicine.trim()),
        },
      });
      setForm({ ...EMPTY_FORM, hospitalId: form.hospitalId });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!patient) return error ? <Alert tone="danger">{error}</Alert> : <Spinner className="py-24" />;

  return (
    <>
      <Link to="/patients" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-fg"><ArrowLeft className="size-4" /> All patients</Link>
      <PatientCard patient={patient} className="mb-6" />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}

      {access === 'queue' ? (
        <Alert>
          This patient's check-in is waiting in your hospital's queue. Take the case from the{' '}
          <Link to="/" className="font-medium text-brand underline">review queue</Link> to see their history and log visits.
        </Alert>
      ) : (
        <div className="grid gap-6 lg:grid-cols-5">
          <div className="space-y-6 lg:col-span-3">
            <Card>
              <CardHeader icon={FilePlus2} title="Log a visit" subtitle={`As Dr. ${user.fullName}`} />
              {saved && <Alert tone="ok" className="mb-3">Visit saved to the patient's record.</Alert>}
              <form onSubmit={save} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Diagnosis"><Input required value={form.diagnosis} onChange={(e) => setForm({ ...form, diagnosis: e.target.value })} /></Field>
                  <Field label="Hospital">
                    <Select value={form.hospitalId} onChange={(e) => setForm({ ...form, hospitalId: e.target.value })}>
                      <option value="">Not specified</option>
                      {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                    </Select>
                  </Field>
                </div>
                <Field label="Treatment"><Textarea rows={2} value={form.treatment} onChange={(e) => setForm({ ...form, treatment: e.target.value })} /></Field>
                <div>
                  <p className="mb-1.5 text-sm font-medium text-fg">Prescription</p>
                  <div className="space-y-2">
                    {form.prescription.map((p, i) => (
                      <div key={i} className="grid grid-cols-[1.4fr_1fr_1fr_auto] gap-2">
                        <Input placeholder="Medicine" value={p.medicine} onChange={(e) => setRow(i, 'medicine', e.target.value)} />
                        <Input placeholder="Dosage" value={p.dosage} onChange={(e) => setRow(i, 'dosage', e.target.value)} />
                        <Input placeholder="Timing" value={p.timing} onChange={(e) => setRow(i, 'timing', e.target.value)} />
                        <Button type="button" variant="ghost" disabled={form.prescription.length === 1} aria-label="Remove"
                          onClick={() => setForm((f) => ({ ...f, prescription: f.prescription.filter((_, j) => j !== i) }))}>
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <Button type="button" variant="ghost" size="sm" className="mt-2" icon={Plus}
                    onClick={() => setForm((f) => ({ ...f, prescription: [...f.prescription, { ...EMPTY_ROW }] }))}>
                    Add medicine
                  </Button>
                </div>
                <Field label="Clinical notes"><Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
                <Button type="submit" loading={busy} disabled={!form.diagnosis.trim()}>Save visit</Button>
              </form>
            </Card>

            <Card>
              <CardHeader icon={History} title="History" subtitle={`${patient.records.length} visits`} />
              <RecordTimeline records={patient.records} />
            </Card>
          </div>

          <div className="lg:col-span-2">
            <div className="lg:sticky lg:top-24">
              <Card className="mb-3 p-4">
                <CardHeader icon={Bot} title="Ask about this patient" subtitle="AI answers from this patient's records only." />
              </Card>
              <ChatPanel
                className="h-[60vh]"
                intro="Summarise history, check past medications and allergies, or find when something happened."
                suggestions={['Summarise this patient', 'Any known allergies?', 'Current medications?']}
                ask={(message, history) => api(`/api/provider/patients/${id}/ask`, { method: 'POST', body: { message, history } })}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
