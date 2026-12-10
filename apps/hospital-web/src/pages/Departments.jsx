import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Plus } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Badge, Button, Card, PageHeader, Spinner } from '@curacare/ui';

export default function Departments() {
  const [departments, setDepartments] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(() => {
    api('/api/hospital/departments').then((d) => setDepartments(d.departments)).catch((e) => setMsg({ tone: 'danger', text: e.message }));
  }, []);
  useEffect(load, [load]);

  const toggle = async (d) => {
    if (d.offered && d.doctors > 0 && !window.confirm(`${d.doctors} doctor(s) work in ${d.name}. Stop offering it to patients anyway?`)) return;
    setBusyId(d.id);
    try {
      const r = await api(`/api/hospital/departments/${d.id}`, { method: d.offered ? 'DELETE' : 'POST' });
      setMsg({ tone: 'ok', text: r.message });
      load();
    } catch (e) {
      setMsg({ tone: 'danger', text: e.message });
    } finally {
      setBusyId(null);
    }
  };

  if (!departments) return msg ? <Alert tone="danger">{msg.text}</Alert> : <Spinner className="py-24" />;

  return (
    <>
      <PageHeader title="Departments" subtitle="Choose which departments patients can select when checking in here." />
      {msg && <Alert tone={msg.tone} className="mb-4">{msg.text}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {departments.map((d, i) => (
          <motion.div key={d.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}>
            <Card className={d.offered ? 'border-brand/40' : ''}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-fg">{d.name}</p>
                  <p className="mt-0.5 text-sm text-muted">{d.description || '—'}</p>
                </div>
                {d.offered ? <Badge tone="ok"><Check className="size-3.5" /> Offered</Badge> : <Badge>Not offered</Badge>}
              </div>
              <div className="mt-4 flex items-center justify-between">
                <span className="text-sm text-muted">{d.doctors} doctor(s)</span>
                <Button size="sm" variant={d.offered ? 'secondary' : 'primary'} icon={d.offered ? undefined : Plus} loading={busyId === d.id} onClick={() => toggle(d)}>
                  {d.offered ? 'Stop offering' : 'Offer'}
                </Button>
              </div>
            </Card>
          </motion.div>
        ))}
      </div>
    </>
  );
}
