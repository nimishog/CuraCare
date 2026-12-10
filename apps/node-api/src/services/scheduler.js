import env from '../config/env.js';

// Schedules a one-off emergency escalation check.
//
// On AWS this creates an EventBridge Scheduler "at()" schedule that invokes
// the jobs Lambda once and then deletes itself, so nothing runs (and the
// database can scale to zero) while there are no open emergencies.
// Locally, the dev server's periodic sweep handles escalation instead.
export async function scheduleEscalation(alertId, delayMs) {
  if (!env.isLambda || !env.scheduler.targetArn) return;

  const { SchedulerClient, CreateScheduleCommand } = await import('@aws-sdk/client-scheduler');
  const client = new SchedulerClient({});
  const at = new Date(Date.now() + delayMs).toISOString().slice(0, 19); // yyyy-mm-ddThh:mm:ss (UTC)

  await client.send(
    new CreateScheduleCommand({
      Name: `escalate-${alertId}`,
      GroupName: env.scheduler.groupName,
      ScheduleExpression: `at(${at})`,
      ScheduleExpressionTimezone: 'UTC',
      FlexibleTimeWindow: { Mode: 'OFF' },
      ActionAfterCompletion: 'DELETE',
      Target: {
        Arn: env.scheduler.targetArn,
        RoleArn: env.scheduler.roleArn,
        Input: JSON.stringify({ type: 'escalate', alertId }),
      },
    }),
  );
}
