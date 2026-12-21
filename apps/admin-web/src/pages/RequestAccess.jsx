import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@curacare/sdk';
import { AccessRequestFlow, AuthLayout } from '@curacare/ui';

// Asking to become a platform admin. A full admin approves it under Admins.
export default function RequestAccess() {
  const [step, setStep] = useState('form');
  const [email, setEmail] = useState('');
  const titles = { form: 'Request admin access', code: 'Verify your email', done: 'Request sent' };
  const subtitles = { form: 'An existing CuraCare admin reviews every request.', code: `Enter the code sent to ${email}.`, done: '' };

  return (
    <AuthLayout
      portal="Admin"
      title={titles[step]}
      subtitle={subtitles[step]}
      footer={<>Already an admin? <Link to="/" className="font-medium text-brand">Sign in</Link></>}
    >
      <AccessRequestFlow
        onStepChange={(next, address) => { setStep(next); setEmail(address); }}
        sendCode={(address) => api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email: address }, auth: false })}
        submit={(body) => api('/api/auth/admin-access/request', { method: 'POST', body: { ...body, role: 'ADMIN' }, auth: false })
          .then(() => ({ message: "Request sent. The CuraCare admins will review it, and you'll get an email when they decide." }))}
      />
    </AuthLayout>
  );
}
