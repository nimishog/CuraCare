import { Sparkles } from 'lucide-react';
import { Button } from './primitives.jsx';

// Public demo logins (seeded by apps/node-api/scripts/seedDemo.js), shown on the
// sign-in pages so visitors can try a portal without asking for an account.
export const DEMO_ACCOUNTS = {
  doctor: { email: 'demo.doctor@example.com', password: 'Demo@1234' },
  hospital: { email: 'demo.hospital@example.com', password: 'Demo@1234' },
  admin: { email: 'demo.admin@example.com', password: 'Demo@1234' }, // read-only
};

export function DemoAccountHint({ account, onUse }) {
  return (
    <div className="mb-4 rounded-xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-fg">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <Sparkles className="size-4 shrink-0 text-brand" aria-hidden="true" />
        <p className="flex-1 whitespace-nowrap font-medium">Demo account</p>
        <Button type="button" size="sm" variant="secondary" className="shrink-0" onClick={() => onUse(account)}>Use demo account</Button>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-muted">
        <dt>Email</dt><dd className="break-all font-medium text-fg">{account.email}</dd>
        <dt>Password</dt><dd className="font-medium text-fg">{account.password}</dd>
      </dl>
    </div>
  );
}
