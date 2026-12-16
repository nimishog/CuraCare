// AWS Lambda entry point for background jobs, invoked by EventBridge Scheduler.
//   { type: 'escalate', alertId }  one-off schedule created when an emergency is raised
//   { type: 'sweep' }              optional safety net: escalate anything overdue
import { escalateAlert, sweepStaleAlerts } from '../services/escalationService.js';
import { assertRlsEnforced } from '../config/prisma.js';

await assertRlsEnforced(); // see lambda/http.js

export async function handler(event) {
  if (event?.type === 'escalate' && event.alertId) {
    const escalated = await escalateAlert(event.alertId);
    // Also catch anything a failed schedule may have missed.
    const swept = await sweepStaleAlerts();
    return { escalated, swept };
  }
  if (event?.type === 'sweep') {
    return { swept: await sweepStaleAlerts() };
  }
  console.warn('[Jobs] Unknown event', JSON.stringify(event).slice(0, 500));
  return { ignored: true };
}
