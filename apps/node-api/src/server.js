// Local development entry point (npm run dev / stack:up).
import env from './config/env.js';
import { assertRlsEnforced, basePrisma, systemPrisma } from './config/prisma.js';
import { startLocalServer } from './localServer.js';
import { startLocalEscalationLoop, stopLocalEscalationLoop } from './services/escalationService.js';
import { emailTransportName } from './services/emailService.js';

async function main() {
  try {
    await assertRlsEnforced();
    await systemPrisma.wsConnection.deleteMany({}); // stale rows from a previous run
  } catch (err) {
    console.error(err.message.startsWith('[RLS]') ? err.message : `[Startup] Cannot reach PostgreSQL: ${err.message}`);
    process.exit(1);
  }

  const server = await startLocalServer({ port: env.port });
  startLocalEscalationLoop();
  console.log(`CuraCare API listening on http://localhost:${server.port} (ws://localhost:${server.port}/ws)`);
  console.log(`[Email] OTP transport: ${emailTransportName()}`);

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Shutdown] ${signal} received`);
    setTimeout(() => process.exit(1), 10_000).unref();
    stopLocalEscalationLoop();
    await server.close();
    await basePrisma.$disconnect().catch(() => {});
    process.exit(0);
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main();
