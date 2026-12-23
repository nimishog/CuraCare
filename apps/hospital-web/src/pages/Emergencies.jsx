import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, Wifi, WifiOff } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Badge, Button, Card, EmptyState, Field, PageHeader, Select, Spinner, Textarea, formatDateTime } from '@curacare/ui';

function CloseForm({ alert, onDone, onCancel }) {
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/api/hospital/emergencies/${alert.id}/resolve`, { method: 'POST', body: { actionTaken: action } });
      onDone('Emergency closed. The patient has been told that help responded.');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="mt-4 space-y-3 rounded-xl border border-line bg-surface-2/50 p-4">
      {error && <Alert tone="danger">{error}</Alert>}
      <Field label="Action taken" hint="Recorded on the emergency and visible to the doctors.">
        <Textarea required rows={2} autoFocus value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. Patient moved to the emergency department, ECG done" />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={!action.trim()} icon={ShieldCheck}>Close emergency</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function OpenEmergency({ alert, doctors, onChanged, onError }) {
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const assigned = alert.doctor; // nobody until the admin assigns one or a doctor responds

  const assign = async (doctorId) => {
    if (!doctorId) return;
    setBusy(true);
    try {
      const r = await api(`/api/hospital/emergencies/${alert.id}/assign`, { method: 'POST', body: { doctorId } });
      onChanged(r.message);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border-danger/50">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-danger-soft text-danger animate-pulse-ring"><AlertTriangle className="size-5" /></span>
          <div>
            <p className="font-semibold text-fg">{alert.flaggedReason}</p>
            <p className="mt-0.5 text-sm text-muted">
              Raised {formatDateTime(alert.createdAt)}{alert.session?.department ? ` · ${alert.session.department.name}` : ''}
            </p>
          </div>
        </div>
        {assigned ? <Badge tone="brand">Assigned</Badge> : alert.escalatedAt ? <Badge tone="warn">Unanswered for 10+ min</Badge> : <Badge tone="danger">Open</Badge>}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label={assigned ? `Assigned to Dr. ${assigned.fullName}` : 'Not assigned: every doctor here is alerted until one responds'}>
          <Select value="" disabled={busy} onChange={(e) => assign(e.target.value)} aria-label="Assign a doctor">
            <option value="">{assigned ? 'Reassign to…' : 'Assign a doctor…'}</option>
            {doctors.filter((d) => d.isActive && d.id !== assigned?.id).map((d) => (
              <option key={d.id} value={d.id}>Dr. {d.fullName} · {d.departments.map((x) => x.name).join(', ') || 'no department'} · {d.load} active</option>
            ))}
          </Select>
        </Field>
        {!closing && <Button variant="secondary" onClick={() => setClosing(true)} icon={ShieldCheck}>Close emergency</Button>}
      </div>
      {closing && <CloseForm alert={alert} onDone={onChanged} onCancel={() => setClosing(false)} />}
    </Card>
  );
}

export default function Emergencies({ tick, live }) {
  const [alerts, setAlerts] = useState(null);
  const [doctors, setDoctors] = useState([]);
  const [msg, setMsg] = useState(null);

  const load = useCallback(() => {
    api('/api/hospital/emergencies').then((d) => setAlerts(d.alerts)).catch((e) => setMsg({ tone: 'danger', text: e.message }));
    api('/api/hospital/doctors').then((d) => setDoctors(d.doctors)).catch(() => {});
  }, []);
  useEffect(load, [load, tick]);

  const open = alerts?.filter((a) => !a.resolved) ?? [];
  const closed = alerts?.filter((a) => a.resolved) ?? [];

  return (
    <>
      <PageHeader
        title="Emergencies"
        subtitle="Assign a doctor or close an emergency. Open alerts first, then the last 7 days."
        actions={<Badge tone={live ? 'ok' : 'neutral'}>{live ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />} {live ? 'Live' : 'Connecting…'}</Badge>}
      />
      {msg && <Alert tone={msg.tone} className="mb-4" action={<button className="cursor-pointer" onClick={() => setMsg(null)}>✕</button>}>{msg.text}</Alert>}
      {!alerts ? <Spinner className="py-24" /> : (
        <>
          {open.length === 0 ? (
            <Alert tone="ok" icon={CheckCircle2} className="mb-6">No open emergencies right now.</Alert>
          ) : (
            <div className="mb-8 space-y-4">
              {open.map((a) => (
                <OpenEmergency key={a.id} alert={a} doctors={doctors}
                  onChanged={(text) => { setMsg({ tone: 'ok', text }); load(); }}
                  onError={(text) => setMsg({ tone: 'danger', text })} />
              ))}
            </div>
          )}
          <h2 className="mb-3 font-semibold text-fg">Closed in the last 7 days</h2>
          {closed.length === 0 ? <EmptyState icon={AlertTriangle} title="Nothing closed recently" /> : (
            <div className="space-y-2">
              {closed.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-fg">{a.flaggedReason}</p>
                    <p className="text-muted">{a.actionTaken ?? 'Closed'}{a.doctor ? ` · Dr. ${a.doctor.fullName}` : ''}</p>
                  </div>
                  <div className="flex items-center gap-2 text-muted"><Badge tone="ok">Closed</Badge>{formatDateTime(a.createdAt)}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
