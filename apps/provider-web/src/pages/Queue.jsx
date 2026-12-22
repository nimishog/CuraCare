import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  AlertTriangle, ClipboardCheck, FileText, Inbox, MessageSquareText, Plus, Printer, Trash2, Wifi, WifiOff,
} from 'lucide-react';
import { api } from '@curacare/sdk';
import HospitalEmergencies from './HospitalEmergencies.jsx';
import {
  Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, PatientCard, Spinner, StatusBadge,
  Textarea, cn, formatDateTime,
} from '@curacare/ui';

const TABS = [
  { id: 'mine', label: 'My queue', query: 'scope=mine' },
  { id: 'unassigned', label: 'Unassigned', query: 'scope=unassigned' },
  { id: 'history', label: 'Reviewed', query: 'scope=mine&status=VERIFIED' },
];
const EMPTY_ROW = { medicine: '', dosage: '', timing: '' };

function List({ title, items }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold tracking-wide text-muted uppercase">{title}</p>
      <div className="flex flex-wrap gap-1.5">{items.map((x, i) => <Badge key={i}>{x}</Badge>)}</div>
    </div>
  );
}

export default function Queue({ user, tick, live, focusSession }) {
  const [tab, setTab] = useState('mine');
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState({ diagnosis: '', treatment: '', notes: '', prescription: [{ ...EMPTY_ROW }] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await api(`/api/provider/sessions?${TABS.find((t) => t.id === tab).query}`);
      setData(d);
      setSelected((cur) => (d.sessions.some((s) => s.id === cur) ? cur : d.sessions[0]?.id ?? null));
    } catch (err) {
      setError(err.message);
    }
  }, [tab]);

  useEffect(() => { load(); }, [load, tick]);
  useEffect(() => { if (focusSession) { setTab('mine'); setSelected(focusSession); } }, [focusSession]);

  useEffect(() => {
    if (!selected) return setDetail(null);
    let cancelled = false;
    api(`/api/provider/sessions/${selected}`)
      .then(({ session }) => {
        if (cancelled) return;
        setDetail(session);
        const r = session.record;
        setForm({
          diagnosis: r?.diagnosis ?? '',
          treatment: r?.treatment ?? '',
          notes: r?.notes ?? '',
          prescription: r?.prescription?.length ? r.prescription : [{ ...EMPTY_ROW }],
        });
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => { cancelled = true; };
  }, [selected, tick]);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const ai = detail?.structuredAiData ?? {};
  const isMine = detail?.doctor?.doctorId === user.D_ID;
  const readOnly = !isMine || ['VERIFIED', 'PENDING'].includes(detail?.status);
  const openAlerts = detail?.alerts?.filter((a) => !a.resolved) ?? [];
  const setRow = (i, k, v) => setForm((f) => ({ ...f, prescription: f.prescription.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }));

  const complete = () =>
    run(async () => {
      await api(`/api/provider/sessions/${detail.id}/verify`, {
        method: 'POST',
        body: {
          ...(form.diagnosis.trim() && { diagnosis: form.diagnosis.trim() }),
          ...(form.treatment.trim() && { treatment: form.treatment.trim() }),
          ...(form.notes.trim() && { notes: form.notes.trim() }),
          prescription: form.prescription.filter((p) => p.medicine.trim()),
        },
      });
      setSelected(null);
      await load();
    });

  const acknowledge = (alertId) => {
    const actionTaken = window.prompt('What action was taken?', 'Patient attended at the emergency desk');
    if (actionTaken) run(async () => { await api(`/api/provider/alerts/${alertId}/acknowledge`, { method: 'POST', body: { actionTaken } }); await load(); });
  };

  return (
    <>
      <PageHeader
        title="Review queue"
        subtitle={data ? `${data.queue} patient${data.queue === 1 ? '' : 's'} waiting for you` : 'Loading…'}
        actions={
          <Badge tone={live ? 'ok' : 'neutral'}>
            {live ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />} {live ? 'Live alerts on' : 'Connecting…'}
          </Badge>
        }
      />
      {error && <Alert tone="danger" className="mb-4" action={<button className="cursor-pointer" onClick={() => setError('')}>✕</button>}>{error}</Alert>}

      <HospitalEmergencies
        tick={tick}
        onResponded={() => load()}
        onOpen={(sessionId) => { setTab('mine'); setSelected(sessionId); }}
      />

      <div className="grid gap-6 lg:grid-cols-[20rem_1fr]">
        {/* queue */}
        <div className="space-y-3">
          <div className="flex rounded-xl border border-line bg-surface p-1">
            {TABS.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={cn('flex-1 cursor-pointer rounded-lg py-1.5 text-sm font-medium transition-colors', tab === t.id ? 'bg-surface-2 text-fg' : 'text-muted hover:text-fg')}>
                {t.label}
              </button>
            ))}
          </div>
          {!data ? <Spinner className="py-10" /> : data.sessions.length === 0 ? (
            <EmptyState icon={Inbox} title="All clear">No patients in this list right now.</EmptyState>
          ) : (
            data.sessions.map((s, i) => (
              <motion.button
                key={s.id}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.03 }}
                onClick={() => setSelected(s.id)}
                className={cn(
                  'w-full cursor-pointer rounded-2xl border p-4 text-left transition-all',
                  s.id === selected ? 'border-brand bg-brand-soft/40' : 'border-line bg-surface hover:border-brand/40',
                  s.status === 'ESCALATED' && 'border-danger/60',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-fg">{s.patient.fullName}</span>
                  <StatusBadge status={s.status} />
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-muted">{s.structuredAiData?.chief_complaint || 'No summary yet'}</p>
                <p className="mt-2 text-xs text-muted">{formatDateTime(s.updatedAt)}{s.department ? ` · ${s.department.name}` : ''}</p>
              </motion.button>
            ))
          )}
        </div>

        {/* detail */}
        {!detail ? (
          <EmptyState icon={ClipboardCheck} title="Select a patient">Choose a patient from the queue to see their AI-prepared summary.</EmptyState>
        ) : (
          <motion.div key={detail.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
            <PatientCard
              patient={detail.patient}
              action={<Link to={`/patients/${detail.patient.id}`}><Button size="sm" variant="secondary" icon={FileText}>Full history</Button></Link>}
            />

            {openAlerts.map((a) => (
              <Alert key={a.id} tone="danger" icon={AlertTriangle} action={<Button size="sm" variant="danger" loading={busy} onClick={() => acknowledge(a.id)}>Acknowledge</Button>}>
                <strong>{a.flaggedReason}</strong> <span className="opacity-80">· {formatDateTime(a.createdAt)}</span>
              </Alert>
            ))}

            {!detail.doctor && (
              <Alert action={<Button size="sm" loading={busy} onClick={() => run(async () => { await api(`/api/provider/sessions/${detail.id}/claim`, { method: 'POST' }); setTab('mine'); })}>Claim patient</Button>}>
                This patient isn't assigned to anyone yet.
              </Alert>
            )}

            <div className="grid gap-5 xl:grid-cols-2">
              <Card>
                <CardHeader title="AI intake summary" subtitle={ai.suggested_specialty ? `Suggested: ${ai.suggested_specialty}` : undefined} />
                <p className="font-medium text-fg">{ai.chief_complaint || 'Not available yet'}</p>
                <p className="mt-2 text-sm leading-relaxed text-muted">{ai.clinical_summary}</p>
                {ai.red_flags?.length > 0 && <Alert tone="danger" className="mt-3">Red flags: {ai.red_flags.join(', ')}</Alert>}
                <div className="mt-4 space-y-3">
                  <List title="Symptoms" items={ai.symptoms?.map((s) => [s.name, s.duration, s.severity].filter(Boolean).join(' · '))} />
                  <List title="Medical history" items={ai.past_medical_history} />
                  <List title="Medications" items={ai.medications} />
                  <List title="Allergies" items={ai.allergies} />
                </div>
                <details className="mt-4 rounded-xl bg-surface-2/60 p-3">
                  <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium text-fg">
                    <MessageSquareText className="size-4" /> Conversation ({detail.questions.length})
                  </summary>
                  <ol className="mt-3 space-y-3 text-sm">
                    {detail.questions.map((q) => (
                      <li key={q.id}><p className="text-muted">{q.question}</p><p className="text-fg">{q.answer ?? '—'}</p></li>
                    ))}
                  </ol>
                </details>
              </Card>

              <Card>
                <CardHeader title={detail.status === 'VERIFIED' ? 'Consultation record' : 'Consultation'} />
                <div className="space-y-3">
                  <Field label="Diagnosis"><Input value={form.diagnosis} disabled={readOnly} onChange={(e) => setForm({ ...form, diagnosis: e.target.value })} /></Field>
                  <Field label="Treatment plan"><Textarea rows={2} value={form.treatment} disabled={readOnly} onChange={(e) => setForm({ ...form, treatment: e.target.value })} /></Field>
                  <div>
                    <p className="mb-1.5 text-sm font-medium text-fg">Prescription</p>
                    <div className="space-y-2">
                      {form.prescription.map((p, i) => (
                        <div key={i} className="grid grid-cols-[1.4fr_1fr_1fr_auto] gap-2">
                          <Input placeholder="Medicine" value={p.medicine} disabled={readOnly} onChange={(e) => setRow(i, 'medicine', e.target.value)} />
                          <Input placeholder="Dosage" value={p.dosage} disabled={readOnly} onChange={(e) => setRow(i, 'dosage', e.target.value)} />
                          <Input placeholder="Timing" value={p.timing} disabled={readOnly} onChange={(e) => setRow(i, 'timing', e.target.value)} />
                          <Button variant="ghost" size="md" disabled={readOnly || form.prescription.length === 1} aria-label="Remove"
                            onClick={() => setForm((f) => ({ ...f, prescription: f.prescription.filter((_, j) => j !== i) }))}>
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                    {!readOnly && (
                      <Button variant="ghost" size="sm" className="mt-2" icon={Plus} onClick={() => setForm((f) => ({ ...f, prescription: [...f.prescription, { ...EMPTY_ROW }] }))}>
                        Add medicine
                      </Button>
                    )}
                  </div>
                  <Field label="Notes"><Textarea rows={2} value={form.notes} disabled={readOnly} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
                </div>
                <div className="mt-5 flex flex-wrap gap-2">
                  {isMine && detail.status !== 'VERIFIED' && (
                    <Button loading={busy} disabled={detail.status === 'PENDING'} onClick={complete} icon={ClipboardCheck}>
                      {detail.status === 'PENDING' ? 'Patient still answering…' : 'Complete & next patient'}
                    </Button>
                  )}
                  <Button variant="secondary" icon={Printer} onClick={() => window.print()}>Print</Button>
                </div>
              </Card>
            </div>
          </motion.div>
        )}
      </div>
    </>
  );
}
