import 'dotenv/config';
import { prisma } from './config/prisma.js';
import { createDocumentProcessingWorker } from './services/documentProcessingWorker.service.js';

const worker = createDocumentProcessingWorker();
let shutdownRequested = false;

function requestShutdown(signal) {
  if (shutdownRequested) return;
  shutdownRequested = true;
  console.log(`[DocuMind AI] Received ${signal}; stopping document worker...`);
  worker.stop().catch(() => {
    console.error('[DocuMind AI] Document worker shutdown failed', {
      code: 'WORKER_SHUTDOWN_FAILED',
    });
    process.exitCode = 1;
  });
}

process.on('SIGINT', () => requestShutdown('SIGINT'));
process.on('SIGTERM', () => requestShutdown('SIGTERM'));

try {
  await prisma.$connect();
  console.log('[DocuMind AI] Document processing worker connected to PostgreSQL');
  await worker.start();
} catch {
  console.error('[DocuMind AI] Document processing worker stopped unexpectedly', {
    code: 'WORKER_START_FAILED',
  });
  process.exitCode = 1;
} finally {
  try {
    await worker.stop();
    console.log('[DocuMind AI] Document worker stopped; Prisma disconnected');
  } catch {
    console.error('[DocuMind AI] Document worker Prisma disconnect failed', {
      code: 'DATABASE_DISCONNECT_FAILED',
    });
    process.exitCode = 1;
  }
}
