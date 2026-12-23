import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/documind_ai_test';
process.env.JWT_ACCESS_SECRET ??= 'test_jwt_access_secret_with_at_least_32_characters';
process.env.SUPABASE_URL ??= 'https://testproject.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key-for-unit-tests';
process.env.SUPABASE_STORAGE_BUCKET ??= 'documind-documents';
process.env.DOCUMENT_WORKER_POLL_INTERVAL_MS ??= '5000';

const {
  createDocumentProcessingWorker,
  MAX_EXTRACTED_TEXT_PREVIEW_CODE_POINTS,
  MAX_PROCESSING_ATTEMPTS,
  PROCESSING_TIMEOUT_MS,
  STALE_PROCESSING_THRESHOLD_MS,
} = await import('../services/documentProcessingWorker.service.js');
const {
  DocumentExtractionError,
  MAX_EXTRACTED_TEXT_BYTES,
} = await import('../services/documentExtraction.utils.js');

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const DOCUMENT_ID = '111e8400-e29b-41d4-a716-446655440001';
const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FIXED_DATE = new Date('2026-12-18T12:00:00.000Z');

function makeDocument(overrides = {}) {
  return {
    id: DOCUMENT_ID,
    userId: USER_ID,
    fileExtension: '.pdf',
    mimeType: 'application/pdf',
    processingAttempts: 0,
    processingStartedAt: null,
    createdAt: FIXED_DATE,
    ...overrides,
  };
}

function makeHarness({
  document = makeDocument(),
  pendingDocuments = [document],
  staleDocuments = [],
  findFirstImpl,
  findManyImpl,
  updateManyImpl,
  downloadImpl,
  extractImpl,
  pollingIntervalMs = 5000,
  processingTimeoutMs = PROCESSING_TIMEOUT_MS,
  staleProcessingThresholdMs = STALE_PROCESSING_THRESHOLD_MS,
  maxProcessingAttempts = MAX_PROCESSING_ATTEMPTS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const calls = {
    findFirst: [],
    findMany: [],
    updateMany: [],
    downloads: [],
    extractions: [],
    disconnects: 0,
    logs: [],
    pollDelays: [],
  };

  const prismaClient = {
    document: {
      findFirst: async (args) => {
        calls.findFirst.push(args);
        if (findFirstImpl) return findFirstImpl(args);
        return pendingDocuments[0] || null;
      },
      findMany: async (args) => {
        calls.findMany.push(args);
        if (findManyImpl) return findManyImpl(args);
        return staleDocuments;
      },
      updateMany: async (args) => {
        calls.updateMany.push(args);
        if (updateManyImpl) return updateManyImpl(args, calls);
        return { count: 1 };
      },
    },
    $disconnect: async () => {
      calls.disconnects += 1;
    },
  };

  const worker = createDocumentProcessingWorker({
    prismaClient,
    downloadDocument: async (args) => {
      calls.downloads.push(args);
      if (downloadImpl) return downloadImpl(args);
      return Buffer.from('verified document bytes');
    },
    runDocumentExtraction: async (format, buffer, timeoutMs) => {
      calls.extractions.push({ format, buffer, timeoutMs });
      if (extractImpl) return extractImpl(format, buffer, timeoutMs);
      return { text: 'Extracted document text.', pageCount: 1 };
    },
    logger: {
      error: (...args) => calls.logs.push(args),
    },
    pollingIntervalMs,
    processingTimeoutMs,
    staleProcessingThresholdMs,
    maxProcessingAttempts,
    dateNow: () => new Date(FIXED_DATE),
    clock: () => FIXED_DATE.getTime(),
    setTimer,
    clearTimer,
  });

  return { worker, calls };
}

function getUpdateByStatus(calls, status) {
  return calls.updateMany.find((call) => call.data.processingStatus === status);
}

function codedError(code, message = 'private internal detail') {
  const error = new Error(message);
  error.code = code;
  return error;
}

describe('document processing worker — atomic claims', () => {
  it('selects the oldest active pending document and atomically increments attempts', async () => {
    const oldest = makeDocument({
      id: 'oldest-document',
      createdAt: new Date(FIXED_DATE.getTime() - 1000),
    });
    const newer = makeDocument({
      id: 'newer-document',
      createdAt: FIXED_DATE,
    });
    const { worker, calls } = makeHarness({
      document: oldest,
      pendingDocuments: [newer, oldest],
      findFirstImpl: async ({ where, orderBy }) => {
        assert.deepEqual(where, { processingStatus: 'PENDING', deletedAt: null });
        assert.deepEqual(orderBy, [{ createdAt: 'asc' }, { id: 'asc' }]);
        return [newer, oldest].sort((a, b) => a.createdAt - b.createdAt)[0];
      },
    });

    const result = await worker.processNextPendingDocument();

    assert.equal(result.status, 'completed');
    assert.deepEqual(calls.findFirst[0].where, {
      processingStatus: 'PENDING',
      deletedAt: null,
    });
    assert.deepEqual(calls.findFirst[0].orderBy, [
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
    assert.deepEqual(calls.updateMany[0].where, {
      id: 'oldest-document',
      processingStatus: 'PENDING',
      deletedAt: null,
      processingAttempts: 0,
    });
    assert.deepEqual(calls.updateMany[0].data, {
      processingStatus: 'PROCESSING',
      processingAttempts: { increment: 1 },
      processingStartedAt: FIXED_DATE,
      processingError: null,
    });
    assert.equal(result.processingAttempts, 1);
    assert.deepEqual(calls.downloads, [{ userId: USER_ID, documentId: 'oldest-document' }]);
  });

  it('does not process a document when the conditional claim loses the race', async () => {
    const { worker, calls } = makeHarness({
      updateManyImpl: async (_args, state) =>
        state.updateMany.length === 1 ? { count: 0 } : { count: 1 },
    });

    const result = await worker.processNextPendingDocument();

    assert.equal(result.status, 'claim_lost');
    assert.deepEqual(calls.downloads, []);
    assert.deepEqual(calls.extractions, []);
  });

  it('serializes overlapping single-document processing calls', async () => {
    let provideCandidate;
    const candidateQuery = new Promise((resolve) => {
      provideCandidate = resolve;
    });
    const { worker, calls } = makeHarness({
      findFirstImpl: () => candidateQuery,
    });

    const first = worker.processNextPendingDocument();
    const second = worker.processNextPendingDocument();
    assert.strictEqual(second, first);
    provideCandidate(makeDocument());

    assert.equal((await first).status, 'completed');
    assert.equal(calls.findFirst.length, 1);
    assert.equal(calls.downloads.length, 1);
  });

  it('does not claim deleted documents', async () => {
    const { worker, calls } = makeHarness({
      pendingDocuments: [],
      findFirstImpl: async ({ where }) => {
        assert.equal(where.deletedAt, null);
        return null;
      },
    });

    assert.equal((await worker.processNextPendingDocument()).status, 'idle');
    assert.equal(calls.updateMany.length, 0);
    assert.equal(calls.downloads.length, 0);
  });

  it('marks a pending document at the attempt limit failed without claiming it again', async () => {
    const exhausted = makeDocument({ processingAttempts: MAX_PROCESSING_ATTEMPTS });
    const { worker, calls } = makeHarness({ document: exhausted });

    const result = await worker.processNextPendingDocument();

    assert.equal(result.status, 'failed');
    assert.equal(calls.updateMany.length, 1);
    assert.equal(calls.updateMany[0].data.processingStatus, 'FAILED');
    assert.deepEqual(calls.downloads, []);
  });
});

describe('document processing worker — successful persistence', () => {
  it('extracts PDF text and persists preview, Unicode statistics, and processing metadata', async () => {
    const text = `alpha  beta\n😀 café ${'x'.repeat(MAX_EXTRACTED_TEXT_PREVIEW_CODE_POINTS + 10)}`;
    const normalizedText = text.replace(/ {2,}/g, ' ');
    const { worker, calls } = makeHarness({
      extractImpl: async () => ({ text, pageCount: 3 }),
    });

    const result = await worker.processNextPendingDocument();
    const completion = getUpdateByStatus(calls, 'COMPLETED');

    assert.equal(result.status, 'completed');
    assert.deepEqual(calls.downloads, [{ userId: USER_ID, documentId: DOCUMENT_ID }]);
    assert.equal(calls.extractions[0].format, 'pdf');
    assert.ok(Buffer.isBuffer(calls.extractions[0].buffer));
    assert.equal(completion.data.extractedText, normalizedText);
    assert.equal(
      Array.from(completion.data.extractedTextPreview).length,
      MAX_EXTRACTED_TEXT_PREVIEW_CODE_POINTS
    );
    assert.equal(
      completion.data.wordCount,
      normalizedText.trim().split(/\s+/u).filter(Boolean).length
    );
    assert.equal(completion.data.characterCount, Array.from(normalizedText).length);
    assert.ok(normalizedText.length > completion.data.characterCount);
    assert.equal(completion.data.pageCount, 3);
    assert.equal(completion.data.processingStatus, 'COMPLETED');
    assert.equal(completion.data.processedAt.toISOString(), FIXED_DATE.toISOString());
    assert.equal(completion.data.processingStartedAt, null);
    assert.equal(completion.data.processingError, null);
    assert.deepEqual(completion.where, {
      id: DOCUMENT_ID,
      processingStatus: 'PROCESSING',
      deletedAt: null,
      processingAttempts: 1,
      processingStartedAt: FIXED_DATE,
    });
  });

  it('extracts DOCX text and persists null page count', async () => {
    const docx = makeDocument({
      fileExtension: '.docx',
      mimeType: DOCX_MIME_TYPE,
    });
    const { worker, calls } = makeHarness({
      document: docx,
      pendingDocuments: [docx],
      extractImpl: async () => ({ text: 'Heading\n\nFirst paragraph.\n\nTable cell', pageCount: null }),
    });

    const result = await worker.processNextPendingDocument();
    const completion = getUpdateByStatus(calls, 'COMPLETED');

    assert.equal(result.status, 'completed');
    assert.equal(calls.extractions[0].format, 'docx');
    assert.equal(completion.data.extractedText, 'Heading\n\nFirst paragraph.\n\nTable cell');
    assert.equal(completion.data.pageCount, null);
    assert.equal(completion.data.wordCount, 5);
  });

  it('does not complete a document when completion persistence fails', async () => {
    const { worker, calls } = makeHarness({
      updateManyImpl: async (_args, state) => {
        if (state.updateMany.length === 1) return { count: 1 };
        throw new Error('database connection includes a secret');
      },
    });

    const result = await worker.processNextPendingDocument();

    assert.equal(result.status, 'completion_persistence_failed');
    assert.equal(calls.logs[0][1].code, 'DATABASE_UPDATE_FAILED');
    assert.equal(JSON.stringify(calls.logs).includes('secret'), false);
  });
});

describe('document processing worker — terminal failures and retries', () => {
  const terminalCases = [
    {
      name: 'corrupt document',
      error: new DocumentExtractionError('DOCUMENT_CORRUPT'),
      status: 'FAILED',
      message: 'Document is malformed or corrupt.',
    },
    {
      name: 'encrypted PDF',
      error: new DocumentExtractionError('DOCUMENT_ENCRYPTED'),
      status: 'FAILED',
      message: 'Encrypted documents are not supported.',
    },
    {
      name: 'empty extraction',
      extraction: { text: ' \n\t ', pageCount: 1 },
      status: 'FAILED',
      message: 'Document contains no extractable text.',
    },
    {
      name: 'unsupported file type',
      document: makeDocument({ fileExtension: '.txt', mimeType: 'text/plain' }),
      status: 'FAILED',
      message: 'Document type is not supported.',
    },
    {
      name: 'checksum mismatch',
      downloadError: codedError('DOCUMENT_CHECKSUM_MISMATCH', 'private hash and object key'),
      status: 'FAILED',
      message: 'Stored document integrity verification failed.',
    },
    {
      name: 'extracted-text limit',
      extraction: { text: 'é'.repeat(Math.floor(MAX_EXTRACTED_TEXT_BYTES / 2) + 1), pageCount: 1 },
      status: 'FAILED',
      message: 'Extracted text exceeds the maximum size.',
    },
    {
      name: 'PDF page limit',
      extraction: { text: 'valid text', pageCount: 501 },
      status: 'FAILED',
      message: 'Document exceeds the maximum page count.',
    },
  ];

  for (const testCase of terminalCases) {
    it(`marks ${testCase.name} terminally failed with a sanitized message`, async () => {
      const { worker, calls } = makeHarness({
        document: testCase.document || makeDocument(),
        pendingDocuments: [testCase.document || makeDocument()],
        downloadImpl: testCase.downloadError
          ? async () => {
              throw testCase.downloadError;
            }
          : undefined,
        extractImpl: testCase.error
          ? async () => {
              throw testCase.error;
            }
          : testCase.extraction
            ? async () => testCase.extraction
            : undefined,
      });

      const result = await worker.processNextPendingDocument();
      const failure = getUpdateByStatus(calls, 'FAILED');

      assert.equal(result.status, 'failed');
      assert.equal(failure.data.processingError, testCase.message);
      assert.equal(failure.data.processingStartedAt, null);
      assert.equal(failure.where.processingAttempts, 1);
      assert.equal(JSON.stringify(failure).includes('private hash'), false);
    });
  }

  it('retries transient storage failures with bounded backoff while attempts remain', async () => {
    const providerFailure = codedError(
      'STORAGE_DOWNLOAD_FAILED',
      'provider payload contains a private storage key'
    );
    const { worker, calls } = makeHarness({
      downloadImpl: async () => {
        throw providerFailure;
      },
    });

    const result = await worker.processNextPendingDocument();
    const retry = getUpdateByStatus(calls, 'PENDING');

    assert.equal(result.status, 'retry_scheduled');
    assert.equal(result.retryDelayMs, 1000);
    assert.equal(retry.data.processingStartedAt, null);
    assert.equal(retry.data.processingError, 'Storage download failed; retry scheduled.');
    assert.equal(retry.where.processingAttempts, 1);
    assert.equal(JSON.stringify(retry).includes('private storage key'), false);
    assert.deepEqual(calls.extractions, []);
  });

  it('fails transient storage errors at the third attempt without retrying again', async () => {
    const document = makeDocument({ processingAttempts: MAX_PROCESSING_ATTEMPTS - 1 });
    const { worker, calls } = makeHarness({
      document,
      pendingDocuments: [document],
      downloadImpl: async () => {
        throw codedError('STORAGE_DOWNLOAD_FAILED');
      },
    });

    const result = await worker.processNextPendingDocument();
    const failure = getUpdateByStatus(calls, 'FAILED');

    assert.equal(result.status, 'failed');
    assert.equal(result.processingAttempts, MAX_PROCESSING_ATTEMPTS);
    assert.equal(failure.data.processingError, 'Storage download failed after the maximum number of attempts.');
    assert.equal(getUpdateByStatus(calls, 'PENDING'), undefined);
  });

  it('times out a document instead of persisting an extraction that exceeds the limit', async () => {
    const { worker, calls } = makeHarness({
      processingTimeoutMs: 10,
      extractImpl: () => new Promise(() => {}),
    });

    const result = await worker.processNextPendingDocument();
    const failure = getUpdateByStatus(calls, 'FAILED');

    assert.equal(result.status, 'failed');
    assert.equal(failure.data.processingError, 'Document processing exceeded the time limit.');
    assert.equal(getUpdateByStatus(calls, 'COMPLETED'), undefined);
  });

  it('does not claim a fourth attempt for a pending exhausted document', async () => {
    const document = makeDocument({ processingAttempts: MAX_PROCESSING_ATTEMPTS });
    const { worker, calls } = makeHarness({ document });

    const result = await worker.processNextPendingDocument();

    assert.equal(result.status, 'failed');
    assert.equal(calls.updateMany[0].data.processingStatus, 'FAILED');
    assert.equal(calls.updateMany[0].data.processingAttempts, undefined);
    assert.equal(calls.downloads.length, 0);
  });

  it('does not persist raw extraction error messages', async () => {
    const { worker, calls } = makeHarness({
      extractImpl: async () => {
        throw codedError('DOCUMENT_CORRUPT', 'parser exposed private document contents');
      },
    });

    await worker.processNextPendingDocument();
    const failure = getUpdateByStatus(calls, 'FAILED');

    assert.equal(failure.data.processingError, 'Document is malformed or corrupt.');
    assert.equal(JSON.stringify(failure).includes('private document contents'), false);
  });

  it('logs a sanitized operational failure when the database cannot persist a failure', async () => {
    const { worker, calls } = makeHarness({
      downloadImpl: async () => {
        throw codedError('STORAGE_DOWNLOAD_FAILED');
      },
      updateManyImpl: async (_args, state) => {
        if (state.updateMany.length === 1) return { count: 1 };
        throw new Error('database URL contains credentials');
      },
    });

    const result = await worker.processNextPendingDocument();

    assert.equal(result.status, 'failure_persistence_failed');
    assert.equal(calls.logs[0][1].code, 'DATABASE_UPDATE_FAILED');
    assert.equal(JSON.stringify(calls.logs).includes('credentials'), false);
  });
});

describe('document processing worker — stale recovery', () => {
  it('requeues stale processing documents below the attempt limit', async () => {
    const stale = makeDocument({
      processingStatus: 'PROCESSING',
      processingAttempts: 2,
      processingStartedAt: new Date(FIXED_DATE.getTime() - STALE_PROCESSING_THRESHOLD_MS - 1),
    });
    const { worker, calls } = makeHarness({ staleDocuments: [stale] });

    assert.equal(await worker.recoverStaleProcessingDocuments(), 1);
    assert.deepEqual(calls.updateMany[0].where, {
      id: DOCUMENT_ID,
      processingStatus: 'PROCESSING',
      deletedAt: null,
      processingAttempts: 2,
      processingStartedAt: stale.processingStartedAt,
    });
    assert.deepEqual(calls.updateMany[0].data, {
      processingStatus: 'PENDING',
      processingStartedAt: null,
      processingError: 'Processing was interrupted; retry scheduled.',
    });
  });

  it('does not reset recent processing documents', async () => {
    const { worker, calls } = makeHarness({ staleDocuments: [] });

    assert.equal(await worker.recoverStaleProcessingDocuments(), 0);
    assert.deepEqual(calls.findMany[0].where.OR, [
      { processingStartedAt: null },
      {
        processingStartedAt: {
          lt: new Date(FIXED_DATE.getTime() - STALE_PROCESSING_THRESHOLD_MS),
        },
      },
    ]);
    assert.equal(calls.updateMany.length, 0);
  });

  it('marks stale documents exhausted at the maximum attempt limit as failed', async () => {
    const stale = makeDocument({
      processingStatus: 'PROCESSING',
      processingAttempts: MAX_PROCESSING_ATTEMPTS,
      processingStartedAt: new Date(FIXED_DATE.getTime() - STALE_PROCESSING_THRESHOLD_MS - 1),
    });
    const { worker, calls } = makeHarness({ staleDocuments: [stale] });

    assert.equal(await worker.recoverStaleProcessingDocuments(), 1);
    assert.equal(calls.updateMany[0].data.processingStatus, 'FAILED');
    assert.equal(calls.updateMany[0].data.processingStartedAt, null);
    assert.equal(
      calls.updateMany[0].data.processingError,
      'Processing was interrupted after the maximum number of attempts.'
    );
  });

  it('does not count a stale recovery whose conditional update loses the race', async () => {
    const stale = makeDocument({
      processingStatus: 'PROCESSING',
      processingAttempts: 1,
      processingStartedAt: new Date(FIXED_DATE.getTime() - STALE_PROCESSING_THRESHOLD_MS - 1),
    });
    const { worker } = makeHarness({
      staleDocuments: [stale],
      updateManyImpl: async () => ({ count: 0 }),
    });

    assert.equal(await worker.recoverStaleProcessingDocuments(), 0);
  });

  it('prevents overlapping recovery queries in one worker instance', async () => {
    let finishQuery;
    const { worker, calls } = makeHarness({
      findManyImpl: () => new Promise((resolve) => {
        finishQuery = () => resolve([]);
      }),
    });

    const firstRecovery = worker.recoverStaleProcessingDocuments();
    assert.equal(await worker.recoverStaleProcessingDocuments(), 0);
    assert.equal(calls.findMany.length, 1);
    finishQuery();
    assert.equal(await firstRecovery, 0);
  });
});

describe('document processing worker — polling and shutdown', () => {
  it('applies retry backoff before the next polling attempt', async () => {
    let observeBackoff;
    const backoffObserved = new Promise((resolve) => {
      observeBackoff = resolve;
    });
    const delays = [];
    const { worker, calls } = makeHarness({
      pollingIntervalMs: 250,
      downloadImpl: async () => {
        throw codedError('STORAGE_DOWNLOAD_FAILED');
      },
      setTimer: (_callback, delayMs) => {
        delays.push(delayMs);
        if (delayMs === 1000) observeBackoff();
        return { delayMs };
      },
      clearTimer: () => {},
    });

    const loopPromise = worker.start();
    await backoffObserved;
    assert.ok(delays.includes(1000));
    await worker.stop();
    await loopPromise;
    assert.equal(calls.disconnects, 1);
  });

  it('uses the configured polling interval and does not start duplicate loops', async () => {
    const delays = [];
    const { worker, calls } = makeHarness({
      pollingIntervalMs: 2345,
      pendingDocuments: [],
      setTimer: (callback, delayMs) => {
        delays.push(delayMs);
        return setTimeout(callback, 1);
      },
    });

    const firstLoop = worker.start();
    assert.strictEqual(worker.start(), firstLoop);

    await new Promise((resolve) => {
      const check = () => {
        if (calls.findFirst.length >= 2) {
          resolve();
        } else {
          setTimeout(check, 1);
        }
      };
      check();
    });

    await worker.stop();
    assert.ok(delays.includes(2345));
    assert.equal(calls.disconnects, 1);
  });

  it('prevents a second worker instance from starting another loop in the same process', async () => {
    const first = makeHarness({ pendingDocuments: [] });
    const second = makeHarness({ pendingDocuments: [] });
    const firstLoop = first.worker.start();

    assert.throws(() => second.worker.start(), /polling loop is already running/);
    await first.worker.stop();
    await firstLoop;
    await second.worker.stop();
  });

  it('waits for the active document to finish before shutdown and disconnects Prisma', async () => {
    let markExtractionStarted;
    let finishExtraction;
    const extractionStarted = new Promise((resolve) => {
      markExtractionStarted = resolve;
    });
    const extractionResult = new Promise((resolve) => {
      finishExtraction = resolve;
    });
    const { worker, calls } = makeHarness({
      processingTimeoutMs: 1000,
      extractImpl: () => {
        markExtractionStarted();
        return extractionResult;
      },
    });

    const loopPromise = worker.start();
    await extractionStarted;
    const stopPromise = worker.stop();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(calls.disconnects, 0);

    finishExtraction({ text: 'Completed before shutdown.', pageCount: 1 });
    await stopPromise;
    await loopPromise;
    assert.equal(calls.disconnects, 1);
    assert.equal(getUpdateByStatus(calls, 'COMPLETED').data.extractedText, 'Completed before shutdown.');
  });
});
