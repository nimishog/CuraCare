import { ShieldCheck } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Alert, ChatPanel, PageHeader } from '@curacare/ui';

export default function Assistant() {
  return (
    <>
      <PageHeader title="Ask my records" subtitle="A health assistant grounded only in your own visits and check-ins." />
      <Alert icon={ShieldCheck} className="mb-4">
        The assistant explains your records; it does not diagnose or replace your doctor. In an emergency, call 112.
      </Alert>
      <ChatPanel
        className="h-[62vh]"
        intro="Ask anything about your past visits: medicines, diagnoses, what a term means, or when something happened."
        suggestions={['What medicines am I currently taking?', 'Summarise my last visit', 'Do I have any allergies on record?']}
        placeholder="e.g. What did the doctor prescribe for my stomach?"
        ask={(message, history) => api('/api/citizen/chat', { method: 'POST', body: { message, history } })}
      />
    </>
  );
}
