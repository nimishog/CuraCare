// AWS Lambda entry point for the API Gateway WebSocket API ($connect, $disconnect, $default).
import env from '../config/env.js';
import { onConnect, onDisconnect, onMessage } from '../services/wsHandlers.js';
import { sendToConnection } from '../services/realtime.js';
import { assertRlsEnforced } from '../config/prisma.js';

await assertRlsEnforced(); // see lambda/http.js

export async function handler(event) {
  const { routeKey, connectionId, domainName, stage } = event.requestContext;
  // This function can't reference its own API in CloudFormation (circular),
  // so learn the management endpoint from the first event.
  env.realtime.wsApiEndpoint ??= `https://${domainName}/${stage}`;
  try {
    if (routeKey === '$connect') {
      await onConnect(connectionId);
    } else if (routeKey === '$disconnect') {
      await onDisconnect(connectionId);
    } else {
      const reply = await onMessage(connectionId, event.body ?? '');
      if (reply) await sendToConnection(connectionId, reply);
    }
    return { statusCode: 200 };
  } catch (err) {
    console.error(`[WS] ${routeKey} failed:`, err);
    return { statusCode: 500 };
  }
}
