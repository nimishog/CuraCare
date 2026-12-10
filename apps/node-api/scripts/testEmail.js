// Sends a test OTP email to check the SMTP settings.
// Usage: npm run test-email -- you@example.com
import { sendOtpEmail, verifyEmailTransport, emailTransportName } from '../src/services/emailService.js';

const to = process.argv[2];
if (!to) {
  console.error('Usage: npm run test-email -- you@example.com');
  process.exit(1);
}

try {
  console.log(`Transport: ${emailTransportName()}`);
  if (await verifyEmailTransport()) console.log('SMTP login OK');
  await sendOtpEmail(to, '123456', 'PATIENT_AUTH');
  console.log(`Test email sent to ${to}`);
} catch (err) {
  console.error('Sending failed:', err.message);
  if (/Username and Password not accepted|535/.test(err.message)) {
    console.error('Gmail rejected the login. Use a 16-character App Password (https://myaccount.google.com/apppasswords), not your normal password.');
  }
  process.exitCode = 1;
}
