// Local development server: Express + a WebSocket endpoint at /ws that
// speaks the same protocol as the API Gateway WebSocket API in production.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';

import env from './config/env.js';
import { basePrisma, systemPrisma } from './config/prisma.js';
import { createApp } from './app.js';
import { setLocalSender } from './services/realtime.js';
import { onConnect, onDisconnect, onMessage } from './services/wsHandlers.js';
import { startLocalEscalationLoop, stopLocalEscalationLoop } from './services/escalationService.js';
import { emailTransportName } from './services/emailService.js';

async function main() {
  try {
    await systemPrisma.wsConnection.deleteMany({}); // stale rows from a previous run
  } catch (err) {
    console.error('[Startup] Cannot reach PostgreSQL:', err.message);
    process.exit(1);
  }

  const app = createApp();
  const httpServer = createServer(app);

  // ---- local WebSocket server ----
  const sockets = new Map();
  setLocalSender((connectionId, payload) => {
    const ws = sockets.get(connectionId);
    if (!ws || ws.readyState !== ws.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  });

  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 16 * 1024 });
  wss.on('connection', async (ws, req) => {
    if (req.headers.origin && !env.frontendUrls.includes(req.headers.origin)) {
      ws.close(1008, 'Origin not allowed');
      return;
    }
    const connectionId = randomUUID();
    sockets.set(connectionId, ws);
    // Attach listeners synchronously and gate them on the connection row:
    // frames that arrive while it is being stored must not be dropped.
    const ready = onConnect(connectionId).catch((err) => console.error('[WS] connect', err.message));

    ws.on('message', async (data) => {
      await ready;
      const reply = await onMessage(connectionId, data.toString()).catch(() => ({ type: 'error', message: 'Server error' }));
      if (reply && ws.readyState === ws.OPEN) ws.send(JSON.stringify(reply));
    });
    ws.on('close', () => {
      sockets.delete(connectionId);
      onDisconnect(connectionId).catch(() => {});
    });
  });

  startLocalEscalationLoop();

  httpServer.listen(env.port, () => {
    console.log(`CuraCare API listening on http://localhost:${env.port} (ws://localhost:${env.port}/ws)`);
    console.log(`[Email] OTP transport: ${emailTransportName()}`);
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Shutdown] ${signal} received`);
    setTimeout(() => process.exit(1), 10_000).unref();
    stopLocalEscalationLoop();
    for (const ws of wss.clients) ws.terminate();
    await new Promise((resolve) => httpServer.close(resolve));
    await basePrisma.$disconnect().catch(() => {});
    process.exit(0);
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main();
