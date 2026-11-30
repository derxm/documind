import 'dotenv/config';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import app from './app.js';

const PORT = env.PORT;
let server;
let isShuttingDown = false;

async function startServer() {
  try {
    await prisma.$connect();
    console.log('[DocuMind AI] PostgreSQL connected via Prisma');

    server = app.listen(PORT, () => {
      console.log(`[DocuMind AI] Server running on port ${PORT} in ${env.NODE_ENV} mode`);
    });
  } catch (error) {
    console.error('[DocuMind AI] Failed to start server:', error.message);
    await prisma.$disconnect().catch(() => {});
    process.exit(1);
  }
}

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[DocuMind AI] Received ${signal}. Shutting down gracefully...`);

  const forceExitTimer = setTimeout(() => {
    console.error('[DocuMind AI] Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await prisma.$disconnect();
    console.log('[DocuMind AI] Prisma disconnected. Shutdown complete.');
    process.exit(0);
  } catch (error) {
    console.error('[DocuMind AI] Error during shutdown:', error.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
