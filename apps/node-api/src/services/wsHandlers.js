import { systemPrisma as db } from '../config/prisma.js';
import { loadUser, resolveUserFromToken } from '../middleware/authMiddleware.js';
import { acknowledgeAlert, doctorCanAccessSession } from './emergencyService.js';

// Protocol (JSON text frames), shared by API Gateway and the local dev server:
//   client -> { action: 'auth', token }            server -> { type: 'auth_ok' } | { type: 'error' }
//   client -> { action: 'subscribe', sessionId }   server -> { type: 'subscribed', sessionId }
//   client -> { action: 'ack_emergency', alertId, actionTaken }
//   client -> { action: 'ping' }                   server -> { type: 'pong' }
//   server -> { type: 'event', event, data }
// Tokens are sent in a message after connecting, never in the URL (URLs end up in logs).

const CONNECTION_TTL_MS = 2 * 60 * 60_000; // API Gateway's maximum connection duration

export async function onConnect(connectionId) {
  await db.wsConnection.create({
    data: { connectionId, rooms: [], expiresAt: new Date(Date.now() + CONNECTION_TTL_MS) },
  });
  // Opportunistic cleanup of connections that disappeared without $disconnect.
  db.wsConnection.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});
}

export async function onDisconnect(connectionId) {
  await db.wsConnection.deleteMany({ where: { connectionId } });
}

async function roomsFor(user) {
  if (user.role === 'DOCTOR') {
    const links = await db.hospitalDoctor.findMany({
      where: { doctorId: user.doctorProfileId },
      select: { hospitalId: true },
    });
    return [`doctor:${user.doctorProfileId}`, ...links.map((l) => `hospital:${l.hospitalId}`)];
  }
  if (user.role === 'PATIENT') return [`patient:${user.patientProfileId}`];
  if (user.role === 'ADMIN') return ['admin'];
  if (user.role === 'HOSPITAL_ADMIN') return [`hospital-admins:${user.hospitalId}`];
  return [];
}

async function connectionUser(connectionId) {
  const conn = await db.wsConnection.findUnique({ where: { connectionId } });
  if (!conn?.userId) return { conn, user: null };
  return { conn, user: await loadUser({ id: conn.userId }).catch(() => null) };
}

/** Handles one client message and returns the reply payload (or null). */
export async function onMessage(connectionId, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return { type: 'error', message: 'Invalid JSON' };
  }

  switch (msg?.action) {
    case 'ping':
      return { type: 'pong' };

    case 'auth': {
      let user = null;
      try {
        user = typeof msg.token === 'string' ? await resolveUserFromToken(msg.token) : null;
      } catch (err) {
        return { type: 'error', message: err.status === 403 ? err.message : 'Invalid token' };
      }
      if (!user) return { type: 'error', message: 'Invalid token' };
      await db.wsConnection.upsert({
        where: { connectionId },
        create: { connectionId, userId: user.id, rooms: await roomsFor(user), expiresAt: new Date(Date.now() + CONNECTION_TTL_MS) },
        update: { userId: user.id, rooms: await roomsFor(user) },
      });
      return { type: 'auth_ok', role: user.role };
    }

    case 'subscribe': {
      const { conn, user } = await connectionUser(connectionId);
      if (!user) return { type: 'error', message: 'Authenticate first' };
      if (typeof msg.sessionId !== 'string') return { type: 'error', message: 'Invalid session' };

      const session = await db.intakeSession
        .findUnique({
          where: { id: msg.sessionId },
          select: { patientId: true, doctorId: true, hospitalId: true, departmentId: true },
        })
        .catch(() => null);
      const allowed =
        session &&
        ((user.role === 'PATIENT' && session.patientId === user.patientProfileId) ||
          (user.role === 'DOCTOR' && (await doctorCanAccessSession(user.doctorProfileId, session))));
      if (!allowed) return { type: 'error', message: 'Not authorized for this session' };

      const room = `session:${msg.sessionId}`;
      if (!conn.rooms.includes(room)) {
        await db.wsConnection.update({ where: { connectionId }, data: { rooms: { push: room } } });
      }
      return { type: 'subscribed', sessionId: msg.sessionId };
    }

    case 'ack_emergency': {
      const { user } = await connectionUser(connectionId);
      if (user?.role !== 'DOCTOR') return { type: 'error', message: 'Only doctors can acknowledge emergencies' };
      try {
        const alert = await acknowledgeAlert({
          alertId: msg.alertId,
          doctorProfileId: user.doctorProfileId,
          actionTaken: String(msg.actionTaken || 'Acknowledged').slice(0, 2000),
        });
        return { type: 'ack_ok', alertId: alert.id };
      } catch (err) {
        return { type: 'error', message: err.status && err.status < 500 ? err.message : 'Failed to acknowledge' };
      }
    }

    default:
      return { type: 'error', message: 'Unknown action' };
  }
}
