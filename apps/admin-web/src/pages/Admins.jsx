import { useCallback, useEffect, useState } from 'react';
import { Check, ShieldCheck, UserPlus, X } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Badge, Button, Card, CardHeader, DataTable, EmptyState, Input, PageHeader, cn, formatDate, formatDateTime } from '@curacare/ui';

const HISTORY = ['approved', 'rejected'];

// What a request asks for: platform admin, or the admin of one hospital.
const wants = (r) => (r.role === 'HOSPITAL_ADMIN'
  ? `Hospital admin · ${r.hospital ? r.hospital.name : 'hospital removed'}`
  : 'Platform admin');

// Platform admins: requests to join (approve or reject) and the current
// admins (revoke or restore). Read-only accounts see everything, change nothing.
export default function Admins({ readOnly = false }) {
  const [pending, setPending] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyFilter, setHistoryFilter] = useState('approved');
  const [admins, setAdmins] = useState(null);
  const [me, setMe] = useState(null);
  const [notes, setNotes] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [msg, setMsg] = useState(null);

  const fail = (e) => setMsg({ tone: 'danger', text: e.message });
  const load = useCallback(() => {
    api('/api/admin/access-requests?status=pending').then((d) => setPending(d.requests)).catch(fail);
    api('/api/admin/admins').then((d) => { setAdmins(d.admins); setMe(d.me); }).catch(fail);
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    let current = true;
    setHistory(null);
    api(`/api/admin/access-requests?status=${historyFilter}`).then((d) => current && setHistory(d.requests)).catch(fail);
    return () => { current = false; };
  }, [historyFilter, pending]);

  const act = async (id, fn, success) => {
    setBusyId(id);
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ tone: 'ok', text: success(r) });
      load();
    } catch (e) {
      fail(e);
    } finally {
      setBusyId(null);
    }
  };

  const approve = (r) => act(
    r.id,
    () => api(`/api/admin/access-requests/${r.id}/approve`, { method: 'POST' }),
    (d) => (d.role === 'HOSPITAL_ADMIN'
      ? `Approved: ${d.email} is now ${d.hospital}'s hospital admin (${d.loginId}). They've been emailed to set a password on the hospital panel.`
      : `Approved: ${d.email} is admin ${d.loginId}. They've been emailed to set a password with "Forgot password?".`),
  );
  const reject = (r) => act(
    r.id,
    () => api(`/api/admin/access-requests/${r.id}/reject`, { method: 'POST', body: { note: notes[r.id]?.trim() || undefined } }),
    () => `Rejected ${r.email}. They've been emailed${notes[r.id]?.trim() ? ' with your note' : ''}.`,
  );
  const setActive = (a, isActive) => act(
    a.id,
    () => api(`/api/admin/admins/${a.id}/status`, { method: 'PATCH', body: { isActive } }),
    () => (isActive ? `Restored admin access for ${a.email}.` : `Revoked admin access for ${a.email}; they've been signed out.`),
  );

  return (
    <>
      <PageHeader title="Admins" subtitle="Who can manage the platform, and who has asked to." />
      {msg && <Alert tone={msg.tone} className="mb-4">{msg.text}</Alert>}

      <Card className="mb-6">
        <CardHeader
          icon={UserPlus}
          title="Access requests"
          subtitle={pending ? `${pending.length} waiting for review · platform admins and hospital admins` : 'Loading…'}
        />
        {pending?.length === 0 && <EmptyState title="No requests waiting">People ask from the admin portal's and the hospital panel's sign-in pages.</EmptyState>}
        <div className="space-y-3">
          {pending?.map((r) => (
            <div key={r.id} className="rounded-xl border border-line bg-surface-2/40 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-fg">{r.fullName}</p>
                  <p className="text-sm break-all text-muted">{r.email} · asked {formatDateTime(r.createdAt)}</p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Badge tone={r.role === 'HOSPITAL_ADMIN' ? 'neutral' : 'brand'}>{wants(r)}</Badge>
                  <Badge tone="warn">Pending</Badge>
                </div>
              </div>
              <p className="mt-3 text-sm whitespace-pre-line text-fg">“{r.reason}”</p>
              <fieldset disabled={readOnly} className="mt-4 flex flex-wrap items-center gap-2 disabled:opacity-60">
                <Input
                  aria-label={`Note to ${r.fullName} if rejected`}
                  placeholder="Optional note if you reject"
                  className="min-w-0 flex-1 basis-60"
                  maxLength={500}
                  value={notes[r.id] ?? ''}
                  onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })}
                />
                <Button size="sm" variant="secondary" icon={X} loading={busyId === r.id} onClick={() => reject(r)}>Reject</Button>
                <Button size="sm" icon={Check} loading={busyId === r.id} onClick={() => approve(r)}>Approve</Button>
              </fieldset>
            </div>
          ))}
        </div>
      </Card>

      <Card className="mb-6">
        <CardHeader
          icon={ShieldCheck}
          title="Admins"
          subtitle="Revoking signs the admin out everywhere at once. You can't revoke yourself or the last full admin."
        />
        <DataTable
          rows={admins ?? []}
          empty={admins ? 'No admins' : 'Loading…'}
          columns={[
            { key: 'email', header: 'Admin', render: (a) => <div><p className="font-medium break-all">{a.fullName || a.email || <span className="text-muted">No email on file</span>}</p>{a.fullName && <p className="text-xs break-all text-muted">{a.email}</p>}</div> },
            { key: 'loginId', header: 'ID' },
            {
              key: 'access', header: 'Access', render: (a) => (
                <div className="flex flex-wrap gap-1">
                  {a.isActive ? <Badge tone="ok">Active</Badge> : <Badge tone="danger">Revoked</Badge>}
                  {a.readOnly && <Badge>Read-only</Badge>}
                  {!a.passwordSet && a.isActive && <Badge tone="warn">No password yet</Badge>}
                  {a.id === me && <Badge tone="brand">You</Badge>}
                </div>
              ),
            },
            { key: 'createdAt', header: 'Since', render: (a) => formatDate(a.createdAt) },
            {
              key: 'actions', header: '', render: (a) => (a.id === me ? null : a.isActive
                ? <Button size="sm" variant="secondary" disabled={readOnly} loading={busyId === a.id} onClick={() => setActive(a, false)}>Revoke</Button>
                : <Button size="sm" disabled={readOnly} loading={busyId === a.id} onClick={() => setActive(a, true)}>Restore</Button>),
            },
          ]}
        />
      </Card>

      <Card>
        <CardHeader
          title="Decided requests"
          subtitle="The 200 most recent."
          action={(
            <div className="flex gap-1 rounded-xl border border-line p-1">
              {HISTORY.map((f) => (
                <button key={f} onClick={() => setHistoryFilter(f)} className={cn('cursor-pointer rounded-lg px-3 py-1.5 text-sm capitalize', historyFilter === f ? 'bg-surface-2 text-fg' : 'text-muted')}>{f}</button>
              ))}
            </div>
          )}
        />
        <DataTable
          rows={history ?? []}
          empty={history ? `No ${historyFilter} requests` : 'Loading…'}
          columns={[
            { key: 'fullName', header: 'Person', render: (r) => <div><p className="font-medium">{r.fullName}</p><p className="text-xs break-all text-muted">{r.email}</p></div> },
            { key: 'role', header: 'Asked for', render: (r) => wants(r) },
            { key: 'decidedBy', header: 'Decided by', render: (r) => <span className="break-all">{r.decidedBy ?? '—'}</span> },
            { key: 'decidedAt', header: 'When', render: (r) => (r.decidedAt ? formatDateTime(r.decidedAt) : '—') },
            { key: 'decisionNote', header: 'Note', render: (r) => r.decisionNote || '—' },
          ]}
        />
      </Card>
    </>
  );
}
