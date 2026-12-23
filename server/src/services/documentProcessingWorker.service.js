import { ProcessingStatus } from '@prisma/client';
import { prisma as defaultPrisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { downloadDocumentForProcessing as defaultDownloadDocument } from './document.service.js';
import { runDocumentExtraction as defaultRunDocumentExtraction } from './documentExtractionRunner.js';
import {
  assertExtractedTextWithinLimit,
  DocumentExtractionError,
  MAX_PDF_PAGES,
  normalizeExtractedText,
} from './documentExtraction.utils.js';

export const MAX_PROCESSING_ATTEMPTS = 3;
export const PROCESSING_TIMEOUT_MS = 60_000;
// Five minutes gives a full processing timeout a fivefold stale-job grace window.
export const STALE_PROCESSING_THRESHOLD_MS = 5 * 60_000;
export const MAX_EXTRACTED_TEXT_PREVIEW_CODE_POINTS = 2_000;
export const RETRY_BACKOFF_BASE_MS = 1_000;
export const RETRY_BACKOFF_MAX_MS = 30_000;

const RECOVERY_BATCH_SIZE = 50;
const DOCUMENT_PROCESSING_STATUS = ProcessingStatus;

const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const PROCESSING_ERROR_MESSAGES = Object.freeze({
  DOCUMENT_CORRUPT: 'Document is malformed or corrupt.',
  DOCUMENT_ENCRYPTED: 'Encrypted documents are not supported.',
  DOCUMENT_EMPTY: 'Document contains no extractable text.',
  DOCUMENT_PAGE_LIMIT_EXCEEDED: 'Document exceeds the maximum page count.',
  EXTRACTED_TEXT_LIMIT_EXCEEDED: 'Extracted text exceeds the maximum size.',
  DOCUMENT_EXTRACTION_FAILED: 'Document text extraction failed.',
  DOCUMENT_INPUT_LIMIT_EXCEEDED: 'Document exceeds the maximum input size.',
  DOCUMENT_PROCESSING_TIMEOUT: 'Document processing exceeded the time limit.',
  DOCUMENT_PROCESSING_FAILED: 'Document processing failed.',
  UNSUPPORTED_DOCUMENT_TYPE: 'Document type is not supported.',
  STORAGE_DOWNLOAD_FAILED: 'Document storage download failed.',
  STORAGE_OBJECT_NOT_FOUND: 'Document file is unavailable in storage.',
  STORAGE_OBJECT_EMPTY: 'Stored document is empty.',
  STORAGE_OBJECT_TOO_LARGE: 'Stored document exceeds the maximum file size.',
  DOCUMENT_STORAGE_CONFIGURATION_MISMATCH: 'Document storage configuration is invalid.',
  DOCUMENT_SIZE_MISMATCH: 'Stored document size does not match its database record.',
  DOCUMENT_CHECKSUM_MISMATCH: 'Stored document integrity verification failed.',
});

let activePollingWorker = null;

function createWorkerError(code) {
  const error = new Error(
    PROCESSING_ERROR_MESSAGES[code] || PROCESSING_ERROR_MESSAGES.DOCUMENT_PROCESSING_FAILED
  );
  error.code = PROCESSING_ERROR_MESSAGES[code] ? code : 'DOCUMENT_PROCESSING_FAILED';
  return error;
}

function getErrorCode(error) {
  return typeof error?.code === 'string' && PROCESSING_ERROR_MESSAGES[error.code]
    ? error.code
    : 'DOCUMENT_PROCESSING_FAILED';
}

function getRetryBackoffMs(attempts) {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(RETRY_BACKOFF_BASE_MS * (2 ** exponent), RETRY_BACKOFF_MAX_MS);
}

function selectDocumentFormat(document) {
  const extension =
    typeof document.fileExtension === 'string'
      ? document.fileExtension.toLowerCase()
      : '';
  const mimeType =
    typeof document.mimeType === 'string'
      ? document.mimeType.trim().toLowerCase().split(';')[0]
      : '';
  const extensionFormat =
    extension === '.pdf'
      ? 'pdf'
      : extension === '.docx'
      ? 'docx'
      : null;
  const mimeFormat =
    mimeType === 'application/pdf'
      ? 'pdf'
      : mimeType === DOCX_MIME_TYPE
      ? 'docx'
      : null;

  if (extensionFormat && mimeFormat && extensionFormat !== mimeFormat) {
    throw createWorkerError('UNSUPPORTED_DOCUMENT_TYPE');
  }

  const format = extensionFormat || mimeFormat;
  if (!format) {
    throw createWorkerError('UNSUPPORTED_DOCUMENT_TYPE');
  }
  return format;
}

function countCodePoints(text) {
  // Character statistics count Unicode code points, not UTF-16 code units.
  let count = 0;
  for (const _codePoint of text) {
    count += 1;
  }
  return count;
}

function countWhitespaceTokens(text) {
  // A word is one non-empty token separated by JavaScript whitespace.
  let count = 0;
  let insideToken = false;
  for (const codePoint of text) {
    if (/\s/u.test(codePoint)) {
      insideToken = false;
    } else if (!insideToken) {
      count += 1;
      insideToken = true;
    }
  }
  return count;
}

function takeCodePointPrefix(text, maximumCodePoints) {
  let endOffset = 0;
  let count = 0;
  for (const codePoint of text) {
    if (count === maximumCodePoints) {
      break;
    }
    endOffset += codePoint.length;
    count += 1;
  }
  return text.slice(0, endOffset);
}

function createProcessingTimeoutError() {
  return createWorkerError('DOCUMENT_PROCESSING_TIMEOUT');
}

function withTimeout(operation, timeoutMs, setTimer, clearTimer) {
  if (timeoutMs <= 0) {
    return Promise.reject(createProcessingTimeoutError());
  }

  let timer;
  const operationPromise = Promise.resolve().then(operation);
  const timeoutPromise = new Promise((_resolve, reject) => {
    timer = setTimer(() => reject(createProcessingTimeoutError()), timeoutMs);
  });

  return Promise.race([operationPromise, timeoutPromise]).finally(() => {
    clearTimer(timer);
  });
}

function getClaimWhere(document) {
  return {
    id: document.id,
    processingStatus: DOCUMENT_PROCESSING_STATUS.PROCESSING,
    deletedAt: null,
    processingAttempts: document.processingAttempts,
    processingStartedAt: document.processingStartedAt,
  };
}

/**
 * Create the single-process MVP document polling worker.
 *
 * Deploy exactly one worker instance in this MVP. Claim updates are conditional,
 * but stale-job recovery is not a distributed lease or multi-instance protocol.
 */
export function createDocumentProcessingWorker({
  prismaClient = defaultPrisma,
  downloadDocument = defaultDownloadDocument,
  runDocumentExtraction = defaultRunDocumentExtraction,
  logger = console,
  pollingIntervalMs = env.DOCUMENT_WORKER_POLL_INTERVAL_MS,
  processingTimeoutMs = PROCESSING_TIMEOUT_MS,
  staleProcessingThresholdMs = STALE_PROCESSING_THRESHOLD_MS,
  maxProcessingAttempts = MAX_PROCESSING_ATTEMPTS,
  dateNow = () => new Date(),
  clock = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (!Number.isSafeInteger(pollingIntervalMs) || pollingIntervalMs < 1) {
    throw new TypeError('Worker polling interval must be a positive integer');
  }
  if (!Number.isSafeInteger(processingTimeoutMs) || processingTimeoutMs < 1) {
    throw new TypeError('Worker processing timeout must be a positive integer');
  }
  if (
    !Number.isSafeInteger(staleProcessingThresholdMs) ||
    staleProcessingThresholdMs <= processingTimeoutMs
  ) {
    throw new TypeError('Stale threshold must exceed the processing timeout');
  }
  if (!Number.isSafeInteger(maxProcessingAttempts) || maxProcessingAttempts < 1) {
    throw new TypeError('Maximum processing attempts must be a positive integer');
  }

  const workerToken = {};
  let recoveryRunning = false;
  let stopRequested = false;
  let started = false;
  let stopped = false;
  let runPromise = null;
  let processingPromise = null;
  let disconnectPromise = null;
  let wakePollingWait = null;

  function logOperationalError(operation, code = 'WORKER_OPERATION_FAILED') {
    logger.error(`[Document Worker] ${operation}`, { code });
  }

  function waitForNextPoll(delayMs) {
    return new Promise((resolve) => {
      let completed = false;
      let timer;

      const finish = () => {
        if (completed) return;
        completed = true;
        clearTimer(timer);
        if (wakePollingWait === finish) {
          wakePollingWait = null;
        }
        resolve();
      };

      timer = setTimer(finish, delayMs);
      wakePollingWait = finish;
    });
  }

  async function recoverStaleProcessingDocuments() {
    if (recoveryRunning) {
      return 0;
    }

    recoveryRunning = true;
    try {
      const staleBefore = new Date(clock() - staleProcessingThresholdMs);
      const candidates = await prismaClient.document.findMany({
        where: {
          processingStatus: DOCUMENT_PROCESSING_STATUS.PROCESSING,
          deletedAt: null,
          OR: [
            { processingStartedAt: null },
            { processingStartedAt: { lt: staleBefore } },
          ],
        },
        orderBy: [{ processingStartedAt: 'asc' }, { id: 'asc' }],
        take: RECOVERY_BATCH_SIZE,
        select: {
          id: true,
          processingAttempts: true,
          processingStartedAt: true,
        },
      });

      let recoveredCount = 0;
      for (const candidate of candidates) {
        const exhausted = candidate.processingAttempts >= maxProcessingAttempts;
        const updateResult = await prismaClient.document.updateMany({
          where: {
            id: candidate.id,
            processingStatus: DOCUMENT_PROCESSING_STATUS.PROCESSING,
            deletedAt: null,
            processingAttempts: candidate.processingAttempts,
            processingStartedAt: candidate.processingStartedAt,
          },
          data: exhausted
            ? {
                processingStatus: DOCUMENT_PROCESSING_STATUS.FAILED,
                processingStartedAt: null,
                processingError: 'Processing was interrupted after the maximum number of attempts.',
              }
            : {
                processingStatus: DOCUMENT_PROCESSING_STATUS.PENDING,
                processingStartedAt: null,
                processingError: 'Processing was interrupted; retry scheduled.',
              },
        });

        if (updateResult.count === 1) {
          recoveredCount += 1;
        }
      }

      return recoveredCount;
    } finally {
      recoveryRunning = false;
    }
  }

  async function findAndClaimPendingDocument() {
    const candidate = await prismaClient.document.findFirst({
      where: {
        processingStatus: DOCUMENT_PROCESSING_STATUS.PENDING,
        deletedAt: null,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        userId: true,
        fileExtension: true,
        mimeType: true,
        processingAttempts: true,
      },
    });

    if (!candidate) {
      return null;
    }

    if (candidate.processingAttempts >= maxProcessingAttempts) {
      const exhaustedResult = await prismaClient.document.updateMany({
        where: {
          id: candidate.id,
          processingStatus: DOCUMENT_PROCESSING_STATUS.PENDING,
          deletedAt: null,
          processingAttempts: { gte: maxProcessingAttempts },
        },
        data: {
          processingStatus: DOCUMENT_PROCESSING_STATUS.FAILED,
          processingStartedAt: null,
          processingError: 'Document exhausted the maximum number of processing attempts.',
        },
      });
      return {
        status: exhaustedResult.count === 1 ? 'failed' : 'claim_lost',
        documentId: candidate.id,
        claimed: false,
      };
    }

    const processingStartedAt = dateNow();
    const claimResult = await prismaClient.document.updateMany({
      where: {
        id: candidate.id,
        processingStatus: DOCUMENT_PROCESSING_STATUS.PENDING,
        deletedAt: null,
        processingAttempts: candidate.processingAttempts,
      },
      data: {
        processingStatus: DOCUMENT_PROCESSING_STATUS.PROCESSING,
        processingAttempts: { increment: 1 },
        processingStartedAt,
        processingError: null,
      },
    });

    if (claimResult.count !== 1) {
      return {
        status: 'claim_lost',
        documentId: candidate.id,
        claimed: false,
      };
    }

    return {
      ...candidate,
      claimed: true,
      processingAttempts: candidate.processingAttempts + 1,
      processingStartedAt,
    };
  }

  async function persistProcessingFailure(document, error) {
    const code = getErrorCode(error);
    const isTransientStorageFailure = code === 'STORAGE_DOWNLOAD_FAILED';
    const shouldRetry =
      isTransientStorageFailure && document.processingAttempts < maxProcessingAttempts;
    const processingError = shouldRetry
      ? 'Storage download failed; retry scheduled.'
      : isTransientStorageFailure
        ? 'Storage download failed after the maximum number of attempts.'
        : PROCESSING_ERROR_MESSAGES[code];

    try {
      const updateResult = await prismaClient.document.updateMany({
        where: getClaimWhere(document),
        data: {
          processingStatus: shouldRetry
            ? DOCUMENT_PROCESSING_STATUS.PENDING
            : DOCUMENT_PROCESSING_STATUS.FAILED,
          processingStartedAt: null,
          processingError,
        },
      });

      if (updateResult.count !== 1) {
        return { status: 'claim_lost', documentId: document.id };
      }
    } catch {
      logOperationalError('Could not persist document processing failure', 'DATABASE_UPDATE_FAILED');
      return { status: 'failure_persistence_failed', documentId: document.id };
    }

    return {
      status: shouldRetry ? 'retry_scheduled' : 'failed',
      documentId: document.id,
      processingAttempts: document.processingAttempts,
      retryDelayMs: shouldRetry ? getRetryBackoffMs(document.processingAttempts) : 0,
    };
  }

  async function persistProcessingResult(document, extracted) {
    const data = {
      extractedText: extracted.text,
      extractedTextPreview: takeCodePointPrefix(
        extracted.text,
        MAX_EXTRACTED_TEXT_PREVIEW_CODE_POINTS
      ),
      pageCount: extracted.pageCount,
      wordCount: countWhitespaceTokens(extracted.text),
      characterCount: countCodePoints(extracted.text),
      processingStatus: DOCUMENT_PROCESSING_STATUS.COMPLETED,
      processedAt: dateNow(),
      processingStartedAt: null,
      processingError: null,
    };

    let updateResult;
    try {
      updateResult = await prismaClient.document.updateMany({
        where: getClaimWhere(document),
        data,
      });
    } catch {
      logOperationalError('Could not persist completed document processing', 'DATABASE_UPDATE_FAILED');
      return { status: 'completion_persistence_failed', documentId: document.id };
    }

    if (updateResult.count !== 1) {
      return { status: 'claim_lost', documentId: document.id };
    }

    return {
      status: 'completed',
      documentId: document.id,
      processingAttempts: document.processingAttempts,
    };
  }

  async function processClaimedDocument(document) {
    const processingStartedAtMs =
      document.processingStartedAt instanceof Date
        ? document.processingStartedAt.getTime()
        : clock();

    try {
      let remainingMs = processingTimeoutMs - (clock() - processingStartedAtMs);
      const buffer = await withTimeout(
        () => downloadDocument({ userId: document.userId, documentId: document.id }),
        remainingMs,
        setTimer,
        clearTimer
      );

      if (!Buffer.isBuffer(buffer)) {
        throw createWorkerError('STORAGE_DOWNLOAD_FAILED');
      }

      const format = selectDocumentFormat(document);
      remainingMs = processingTimeoutMs - (clock() - processingStartedAtMs);
      const extraction = await withTimeout(
        () => runDocumentExtraction(format, buffer, remainingMs),
        remainingMs,
        setTimer,
        clearTimer
      );

      if (!extraction || typeof extraction.text !== 'string') {
        throw createWorkerError('DOCUMENT_EXTRACTION_FAILED');
      }

      assertExtractedTextWithinLimit(extraction.text);
      const text = normalizeExtractedText(extraction.text);
      assertExtractedTextWithinLimit(text);
      if (!text) {
        throw new DocumentExtractionError('DOCUMENT_EMPTY');
      }

      let pageCount = null;
      if (format === 'pdf') {
        if (!Number.isInteger(extraction.pageCount) || extraction.pageCount < 1) {
          throw createWorkerError('DOCUMENT_EXTRACTION_FAILED');
        }
        if (extraction.pageCount > MAX_PDF_PAGES) {
          throw new DocumentExtractionError('DOCUMENT_PAGE_LIMIT_EXCEEDED');
        }
        pageCount = extraction.pageCount;
      }

      if (clock() - processingStartedAtMs >= processingTimeoutMs) {
        throw createProcessingTimeoutError();
      }

      return await persistProcessingResult(document, { text, pageCount });
    } catch (error) {
      return persistProcessingFailure(document, error);
    }
  }

  async function processNextPendingDocumentOnce() {
    const document = await findAndClaimPendingDocument();
    if (!document || document.claimed !== true) {
      return document || { status: 'idle' };
    }
    return processClaimedDocument(document);
  }

  function processNextPendingDocument() {
    if (processingPromise) {
      return processingPromise;
    }

    processingPromise = processNextPendingDocumentOnce().finally(() => {
      processingPromise = null;
    });
    return processingPromise;
  }

  async function runOnce() {
    await recoverStaleProcessingDocuments();
    return processNextPendingDocument();
  }

  async function runPollingLoop() {
    while (!stopRequested) {
      let retryDelayMs = 0;
      try {
        const result = await runOnce();
        retryDelayMs = result?.retryDelayMs || 0;
      } catch {
        logOperationalError('Polling cycle failed', 'WORKER_POLL_FAILED');
      }

      if (!stopRequested) {
        await waitForNextPoll(Math.max(pollingIntervalMs, retryDelayMs));
      }
    }
  }

  function start() {
    if (runPromise) {
      return runPromise;
    }
    if (started || stopped) {
      return Promise.resolve();
    }
    if (activePollingWorker && activePollingWorker !== workerToken) {
      throw new Error('A document processing polling loop is already running in this process');
    }

    started = true;
    activePollingWorker = workerToken;
    runPromise = runPollingLoop().finally(() => {
      runPromise = null;
      if (activePollingWorker === workerToken) {
        activePollingWorker = null;
      }
    });
    return runPromise;
  }

  async function stop() {
    stopped = true;
    stopRequested = true;
    wakePollingWait?.();

    let loopError;
    try {
      if (runPromise) {
        await runPromise;
      }
    } catch (error) {
      loopError = error;
    }

    if (!disconnectPromise) {
      disconnectPromise = Promise.resolve().then(() => prismaClient.$disconnect());
    }
    await disconnectPromise;

    if (loopError) {
      throw loopError;
    }
  }

  return {
    processNextPendingDocument,
    recoverStaleProcessingDocuments,
    runOnce,
    start,
    stop,
  };
}
