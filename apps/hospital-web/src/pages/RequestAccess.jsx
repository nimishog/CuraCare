import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@curacare/sdk';
import { AccessRequestFlow, AuthLayout } from '@curacare/ui';

// Asking to run a hospital in this panel. A CuraCare platform admin reviews it;
// once approved, the person sets a password with "Forgot password?".
export default function RequestAccess() {
  const [step, setStep] = useState('form');
  const [email, setEmail] = useState('');
  const [hospitals, setHospitals] = useState([]);
  useEffect(() => {
    api('/api/catalog/hospitals', { auth: false }).then((d) => setHospitals(d.hospitals)).catch(() => {});
  }, []);

  const titles = { form: 'Request hospital admin access', code: 'Verify your email', done: 'Request sent' };
  const subtitles = {
    form: 'For staff who will manage a hospital on CuraCare. A CuraCare admin reviews every request.',
    code: `Enter the code sent to ${email}.`,
    done: '',
  };

  return (
    <AuthLayout
      portal="Hospital"
      title={titles[step]}
      subtitle={subtitles[step]}
      footer={<>Already have an account? <Link to="/" className="font-medium text-brand">Sign in</Link></>}
    >
      <AccessRequestFlow
        hospitals={hospitals}
        reasonLabel="Your role at the hospital"
        onStepChange={(next, address) => { setStep(next); setEmail(address); }}
        sendCode={(address) => api('/api/auth/admin-access/send-otp', { method: 'POST', body: { email: address }, auth: false })}
        submit={(body) => api('/api/auth/admin-access/request', { method: 'POST', body: { ...body, role: 'HOSPITAL_ADMIN' }, auth: false })
          .then(() => ({ message: "Request sent. A CuraCare admin will review it, and you'll get an email when they decide." }))}
      />
    </AuthLayout>
  );
}
