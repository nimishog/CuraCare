import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bot, CheckCircle2, Database, Mail, RefreshCw, Server, Wifi, XCircle } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, Badge, Button, Card, PageHeader, Spinner, formatDateTime } from '@curacare/ui';

function Check({ icon: Icon, title, ok, warn, children }) {
  return (
    <Card className="flex items-start gap-4">
      <span className="grid size-10 place-items-center rounded-xl bg-surface-2 text-muted"><Icon className="size-5" /></span>
      <div className="flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium text-fg">{title}</p>
          {warn ? <Badge tone="warn"><AlertTriangle className="size-3.5" /> {warn}</Badge>
            : ok === undefined ? null : ok
            ? <Badge tone="ok"><CheckCircle2 className="size-3.5" /> Healthy</Badge>
            : <Badge tone="danger"><XCircle className="size-3.5" /> Problem</Badge>}
        </div>
        <div className="mt-1 text-sm text-muted">{children}</div>
      </div>
    </Card>
  );
}

export default function System() {
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setBusy(true);
    api('/api/admin/system/health').then(setHealth).catch((e) => setError(e.message)).finally(() => setBusy(false));
  }, []);
  useEffect(load, [load]);

  return (
    <>
      <PageHeader title="System monitoring" subtitle={health ? `Checked ${formatDateTime(health.checkedAt)}` : ''}
        actions={<Button variant="secondary" icon={RefreshCw} loading={busy} onClick={load}>Refresh</Button>} />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      {!health ? <Spinner className="py-24" /> : (
        <div className="grid gap-4 md:grid-cols-2">
          <Check icon={Server} title="API" ok={health.api.status === 'ok'}>{health.api.runtime} · {health.api.region}</Check>
          <Check icon={Database} title="PostgreSQL + pgvector" ok={health.database.status === 'ok'}>Query latency {health.database.latencyMs} ms</Check>
          <Check icon={Bot} title="AI service" ok={health.ai.status === 'ok'}>
            {health.ai.models ? Object.entries(health.ai.models).map(([k, v]) => `${k}: ${v}`).join(' · ') : 'Unreachable'}
          </Check>
          {/console|none/.test(health.email.transport) ? (
            <Check icon={Mail} title="Email (OTP delivery)" warn="Not configured">
              Codes are only printed to the API log. Set <code className="text-fg">SMTP_USER</code> and <code className="text-fg">SMTP_PASS</code> (Gmail App Password) in apps/node-api/.env.
            </Check>
          ) : (
            <Check icon={Mail} title="Email (OTP delivery)" ok>Transport: {health.email.transport}</Check>
          )}
          <Check icon={Wifi} title="Realtime">{health.realtime.liveConnections} live WebSocket connection(s)</Check>
        </div>
      )}
    </>
  );
}
