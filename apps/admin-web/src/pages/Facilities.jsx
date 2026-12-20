import { useCallback, useEffect, useState } from 'react';
import { Link2, Plus, UserPlus } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Badge, Button, Card, CardHeader, DataTable, Field, Input, PageHeader, Select } from '@curacare/ui';

export default function Facilities({ readOnly = false }) {
  const [facilities, setFacilities] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [form, setForm] = useState({ name: '', address: '', city: '' });
  const [link, setLink] = useState({ hospitalId: '', departmentId: '' });
  const [ha, setHa] = useState({ hospitalId: '', fullName: '', email: '' });
  const [hospitalAdmins, setHospitalAdmins] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const load = useCallback(() => {
    api('/api/admin/analytics/facilities').then((d) => setFacilities(d.facilities)).catch((e) => setMsg({ tone: 'danger', text: e.message }));
    api('/api/admin/departments?limit=100').then((d) => setDepartments(d.departments)).catch(() => {});
    api('/api/admin/hospital-admins').then((d) => setHospitalAdmins(d.admins)).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const run = async (fn, ok) => {
    setBusy(true);
    setMsg(null);
    try { const r = await fn(); setMsg({ tone: 'ok', text: (typeof ok === 'function' ? ok(r) : ok) }); load(); } catch (e) { setMsg({ tone: 'danger', text: e.message }); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Facilities" subtitle="Capacity and performance per hospital (last 30 days)." />
      {msg && <Alert tone={msg.tone} className="mb-4">{msg.text}</Alert>}
      <DataTable
        rows={facilities ?? []}
        empty={facilities ? 'No facilities yet' : 'Loading…'}
        columns={[
          { key: 'name', header: 'Hospital', render: (f) => <div><p className="font-medium">{f.name}</p><p className="text-xs text-muted">{f.city}</p></div> },
          { key: 'doctors', header: 'Doctors', className: 'tabular-nums' },
          { key: 'departments', header: 'Departments', className: 'tabular-nums' },
          { key: 'queue', header: 'Queue now', className: 'tabular-nums' },
          { key: 'openEmergencies', header: 'Open emergencies', render: (f) => (f.openEmergencies ? <Badge tone="danger">{f.openEmergencies}</Badge> : '0') },
          { key: 'visits30d', header: 'Visits (30d)', className: 'tabular-nums' },
          { key: 'avgReviewMinutes', header: 'Avg. time to review', render: (f) => (f.avgReviewMinutes === null ? '—' : `${f.avgReviewMinutes} min`) },
        ]}
      />
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={Plus} title="Add a hospital" />
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => api('/api/admin/hospitals', { method: 'POST', body: form }).then(() => setForm({ name: '', address: '', city: '' })), 'Hospital created'); }}>
            <fieldset disabled={readOnly} className="space-y-3 disabled:opacity-60">
            <Field label="Name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Address"><Input required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
              <Field label="City"><Input required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
            </div>
            <Button type="submit" loading={busy}>Create</Button>
            </fieldset>
          </form>
        </Card>
        <Card>
          <CardHeader icon={Link2} title="Add a department to a hospital" />
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => api(`/api/admin/hospitals/${link.hospitalId}/departments/${link.departmentId}`, { method: 'POST' }), 'Department linked'); }}>
            <fieldset disabled={readOnly} className="space-y-3 disabled:opacity-60">
            <Field label="Hospital">
              <Select required value={link.hospitalId} onChange={(e) => setLink({ ...link, hospitalId: e.target.value })}>
                <option value="">Select</option>
                {(facilities ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </Select>
            </Field>
            <Field label="Department">
              <Select required value={link.departmentId} onChange={(e) => setLink({ ...link, departmentId: e.target.value })}>
                <option value="">Select</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <Button type="submit" loading={busy}>Link</Button>
            </fieldset>
          </form>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={UserPlus} title="Add a hospital admin" subtitle="They manage one hospital in the hospital panel." />
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => api(`/api/admin/hospitals/${ha.hospitalId}/admins`, { method: 'POST', body: { fullName: ha.fullName, email: ha.email } }).then((r) => { setHa({ hospitalId: '', fullName: '', email: '' }); return r; }), () => 'Hospital admin created. Ask them to open the hospital panel and use "Forgot password?" to set their password.'); }}>
            <fieldset disabled={readOnly} className="space-y-3 disabled:opacity-60">
            <Field label="Hospital">
              <Select required value={ha.hospitalId} onChange={(e) => setHa({ ...ha, hospitalId: e.target.value })}>
                <option value="">Select</option>
                {(facilities ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name"><Input required value={ha.fullName} onChange={(e) => setHa({ ...ha, fullName: e.target.value })} /></Field>
              <Field label="Email"><Input required type="email" value={ha.email} onChange={(e) => setHa({ ...ha, email: e.target.value })} /></Field>
            </div>
            <Button type="submit" loading={busy}>Create hospital admin</Button>
            </fieldset>
          </form>
        </Card>
        <Card>
          <CardHeader title="Hospital admins" subtitle={`${hospitalAdmins.length} account(s)`} />
          <div className="space-y-2">
            {hospitalAdmins.length === 0 && <p className="text-sm text-muted">None yet.</p>}
            {hospitalAdmins.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-3 rounded-xl bg-surface-2/60 px-4 py-2.5 text-sm">
                <div><p className="font-medium text-fg">{a.fullName}</p><p className="text-xs text-muted">{a.email}</p></div>
                <Badge>{a.hospital.name}</Badge>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}