import { useCallback, useEffect, useState } from 'react';
import { Siren } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Badge, Button, formatDateTime } from '@curacare/ui';

/**
 * Open emergencies at the doctor's hospitals that are assigned to them, or to
 * no doctor yet. One assigned to a colleague is theirs alone and isn't listed.
 * Any doctor there can respond to an unassigned one (the first response takes
 * it); the patient's name and history become visible to the doctor who responds.
 */
export default function HospitalEmergencies({ tick, onResponded, onOpen }) {
  const [items, setItems] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api('/api/provider/emergencies').then((d) => setItems(d.emergencies)).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load, tick]);

  const respond = async (e) => {
    const actionTaken = window.prompt('What action was taken?', 'Patient attended at the emergency desk');
    if (!actionTaken) return;
    setBusyId(e.alertId);
    setError('');
    try {
      await api(`/api/provider/alerts/${e.alertId}/acknowledge`, { method: 'POST', body: { actionTaken } });
      load();
      onResponded?.(e);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  if (!items.length && !error) return null;

  return (
    <section aria-labelledby="hospital-emergencies" className="mb-6 rounded-2xl border border-danger/40 bg-danger-soft p-4">
      <h2 id="hospital-emergencies" className="mb-3 flex items-center gap-2 font-semibold text-danger">
        <Siren className="size-4" aria-hidden="true" />
        Open emergencies at your hospital ({items.length})
      </h2>
      {error && <p role="alert" className="mb-2 text-sm text-danger">{error}</p>}
      <ul className="space-y-2">
        {items.map((e) => (
          <li key={e.alertId} className="flex flex-wrap items-center gap-3 rounded-xl bg-surface px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-fg">{e.flaggedReason}</p>
              <p className="text-sm text-muted">
                {e.chiefComplaint ? `${e.chiefComplaint} · ` : ''}{e.hospital?.name} · {formatDateTime(e.createdAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {e.escalated && <Badge tone="warn">Escalated</Badge>}
              <Badge tone={e.assignedTo?.isMe ? 'brand' : 'neutral'}>
                {e.assignedTo?.isMe ? 'Assigned to you' : 'Unassigned: any doctor here can respond'}
              </Badge>
            </div>
            <div className="flex gap-2">
              {e.assignedTo?.isMe && <Button size="sm" variant="secondary" onClick={() => onOpen?.(e.sessionId)}>Open</Button>}
              <Button size="sm" variant="danger" loading={busyId === e.alertId} onClick={() => respond(e)}>Respond</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
