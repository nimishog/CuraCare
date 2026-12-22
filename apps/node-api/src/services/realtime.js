import env from '../config/env.js';
import { systemPrisma as db } from '../config/prisma.js';
import { logSafe } from '../utils/logSafe.js';

// Real-time fan-out over WebSockets.
//
// Connections and their room subscriptions live in Postgres (WsConnection),
// so any process can emit: on AWS, messages are pushed through the API
// Gateway WebSocket management API; locally, through the dev server's sockets.
//
// Rooms: doctor:<doctorProfileId>, hospital:<hospitalId> (its doctors),
//        hospital-admins:<hospitalId>, patient:<patientProfileId>, session:<sessionId>, admin

let localSender = null;
let apiGwClient = null;

/** Used by the local dev server: (connectionId, payload) => boolean (false if gone). */
export function setLocalSender(fn) {
  localSender = fn;
}

async function postToApiGateway(connectionId, payload) {
  if (!apiGwClient) {
    const { ApiGatewayManagementApiClient } = await import('@aws-sdk/client-apigatewaymanagementapi');
    apiGwClient = new ApiGatewayManagementApiClient({ endpoint: env.realtime.wsApiEndpoint });
  }
  const { PostToConnectionCommand } = await import('@aws-sdk/client-apigatewaymanagementapi');
  try {
    await apiGwClient.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: JSON.stringify(payload) }));
    return true;
  } catch (err) {
    if (err?.$metadata?.httpStatusCode === 410 || err?.name === 'GoneException') return false;
    throw err;
  }
}

/** Sends one message to one connection; removes the connection if it's gone. */
export async function sendToConnection(connectionId, payload) {
  let delivered;
  if (localSender) delivered = localSender(connectionId, payload);
  else if (env.realtime.wsApiEndpoint) delivered = await postToApiGateway(connectionId, payload);
  else return false; // realtime not configured

  if (!delivered) await db.wsConnection.deleteMany({ where: { connectionId } });
  return delivered;
}

/** Pushes an event to every connection subscribed to `room`. Never throws. */
export async function emitToRoom(room, event, data) {
  if (!room || room.endsWith(':null') || room.endsWith(':undefined')) return;
  try {
    const connections = await db.wsConnection.findMany({
      where: { rooms: { has: room }, expiresAt: { gt: new Date() } },
      select: { connectionId: true },
    });
    await Promise.allSettled(
      connections.map((c) => sendToConnection(c.connectionId, { type: 'event', event, data })),
    );
  } catch (err) {
    console.error('[Realtime] emit %s to %s failed: %s', logSafe(event), logSafe(room), logSafe(err.message));
  }
}

export const emitToSession = (id, event, data) => id && emitToRoom(`session:${id}`, event, data);
export const emitToDoctor = (id, event, data) => id && emitToRoom(`doctor:${id}`, event, data);
/** Everyone at a hospital: its doctors and its admins. */
export const emitToHospital = (id, event, data) =>
  id && Promise.all([emitToRoom(`hospital:${id}`, event, data), emitToRoom(`hospital-admins:${id}`, event, data)]);
/** Only the hospital's admins (e.g. an emergency already assigned to one doctor). */
export const emitToHospitalAdmins = (id, event, data) => id && emitToRoom(`hospital-admins:${id}`, event, data);
export const emitToPatient = (id, event, data) => id && emitToRoom(`patient:${id}`, event, data);
