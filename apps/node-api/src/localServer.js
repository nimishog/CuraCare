// HTTP + WebSocket server for local development and tests. The /ws endpoint
// speaks the same protocol as the API Gateway WebSocket API in production.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';

import env from './config/env.js';
import { createApp } from './app.js';
import { assertRlsEnforced } from './config/prisma.js';
import { setLocalSender } from './services/realtime.js';
import { onConnect, onDisconnect, onMessage } from './services/wsHandlers.js';

/** Starts the server; resolves to { port, close() }. Use port 0 for a random free port. */
export async function startLocalServer({ port = env.port } = {}) {
  await assertRlsEnforced();
  const httpServer = createServer(createApp());

  const sockets = new Map();
  setLocalSender((connectionId, payload) => {
    const ws = sockets.get(connectionId);
    if (!ws || ws.readyState !== ws.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  });

  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 16 * 1024 });
  wss.on('connection', (ws, req) => {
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

  await new Promise((resolve) => httpServer.listen(port, resolve));

  return {
    port: httpServer.address().port,
    async close() {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      // Drop idle keep-alive sockets too, so `node --watch` restarts don't hit EADDRINUSE.
      const closed = new Promise((resolve) => httpServer.close(resolve));
      httpServer.closeAllConnections();
      await closed;
    },
  };
}
