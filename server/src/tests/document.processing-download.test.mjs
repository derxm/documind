import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/documind_ai_test';
process.env.JWT_ACCESS_SECRET ??= 'test_jwt_access_secret_with_at_least_32_characters';
process.env.SUPABASE_URL ??= 'https://testproject.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key-for-unit-tests';
process.env.SUPABASE_STORAGE_BUCKET ??= 'documind-documents';

const { createDocumentService } = await import('../services/document.service.js');
const { AppError } = await import('../utils/AppError.js');

const USER_A = '550e8400-e29b-41d4-a716-446655440000';
const USER_B = '660e8400-e29b-41d4-a716-446655440099';
const DOCUMENT_ID = '111e8400-e29b-41d4-a716-446655440001';
const STORAGE_KEY = `users/${USER_A}/documents/${DOCUMENT_ID}/lecture.pdf`;
const STORAGE_BUCKET = 'documind-documents';
const CONTENTS = Buffer.from('private document bytes');
const CHECKSUM = crypto.createHash('sha256').update(CONTENTS).digest('hex');

function makeDocument(overrides = {}) {
  return {
    id: DOCUMENT_ID,
    userId: USER_A,
    originalName: 'Lecture-Notes.pdf',
    storageKey: STORAGE_KEY,
    storageProvider: 'SUPABASE',
    storageBucket: STORAGE_BUCKET,
    fileSizeBytes: BigInt(CONTENTS.length),
    checksumSha256: CHECKSUM,
    deletedAt: null,
    ...overrides,
  };
}

function makeService({
  document = makeDocument(),
  findFirstImpl,
  downloadImpl,
  configuredStorageBucket = STORAGE_BUCKET,
} = {}) {
  const calls = {
    findFirst: [],
    download: [],
    mutations: [],
    signedDownload: [],
  };
  const prismaClient = {
    document: {
      findFirst: async (args) => {
        calls.findFirst.push(args);
        if (findFirstImpl) return findFirstImpl(args);
        if (
          !document ||
          document.id !== args.where.id ||
          document.userId !== args.where.userId ||
          document.deletedAt !== args.where.deletedAt
        ) {
          return null;
        }
        return document;
      },
      create: async () => {
        calls.mutations.push('create');
        throw new Error('Unexpected database create');
      },
      updateMany: async () => {
        calls.mutations.push('updateMany');
        throw new Error('Unexpected database update');
      },
    },
  };
  const storageService = {
    uploadObject: async () => ({}),
    downloadObject: async (args) => {
      calls.download.push(args);
      if (downloadImpl) return downloadImpl(args);
      return CONTENTS;
    },
    deleteObject: async () => ({}),
    createSignedDownloadUrl: async (...args) => {
      calls.signedDownload.push(args);
      return { signedUrl: 'https://signed.example/', expiresIn: 60 };
    },
  };
  const service = createDocumentService({
    prismaClient,
    storageService,
    configuredStorageBucket,
  });
  return { service, calls };
}

describe('document service — internal processing download', () => {
  it('downloads the database-derived key for an owned active document and returns verified bytes', async () => {
    const { service, calls } = makeService();

    const result = await service.downloadDocumentForProcessing({
      userId: USER_A,
      documentId: DOCUMENT_ID,
      storageKey: 'untrusted/key',
      storageBucket: 'untrusted-bucket',
      checksumSha256: 'untrusted-checksum',
      ownerId: USER_B,
    });

    assert.strictEqual(result, CONTENTS);
    assert.deepEqual(calls.findFirst, [{
      where: { id: DOCUMENT_ID, userId: USER_A, deletedAt: null },
    }]);
    assert.deepEqual(calls.download, [{ storageKey: STORAGE_KEY }]);
    assert.deepEqual(calls.mutations, []);
    assert.deepEqual(calls.signedDownload, []);
  });

  it('does not download missing, soft-deleted, or other-owner documents', async () => {
    const candidates = [
      { label: 'missing', document: null },
      { label: 'soft deleted', document: makeDocument({ deletedAt: new Date() }) },
      { label: 'wrong owner', document: makeDocument({ userId: USER_B }) },
    ];

    for (const { label, document } of candidates) {
      const { service, calls } = makeService({ document });
      await assert.rejects(
        () =>
          service.downloadDocumentForProcessing({
            userId: USER_A,
            documentId: DOCUMENT_ID,
          }),
        (error) =>
          error instanceof AppError &&
          error.statusCode === 404 &&
          error.code === 'DOCUMENT_NOT_FOUND',
        label
      );
      assert.deepEqual(calls.download, [], label);
      assert.deepEqual(calls.mutations, [], label);
    }
  });

  it('rejects a mismatched owner even if the database adapter returns the record', async () => {
    const { service, calls } = makeService({
      document: makeDocument({ userId: USER_B }),
      findFirstImpl: async () => makeDocument({ userId: USER_B }),
    });

    await assert.rejects(
      () =>
        service.downloadDocumentForProcessing({
          userId: USER_A,
          documentId: DOCUMENT_ID,
        }),
      (error) =>
        error instanceof AppError &&
        error.statusCode === 404 &&
        error.code === 'DOCUMENT_NOT_FOUND'
    );
    assert.deepEqual(calls.download, []);
  });

  it('fails closed for an incorrect provider or configured bucket', async () => {
    const documents = [
      makeDocument({ storageProvider: 'OTHER' }),
      makeDocument({ storageBucket: 'different-bucket' }),
    ];

    for (const document of documents) {
      const { service, calls } = makeService({ document });
      await assert.rejects(
        () =>
          service.downloadDocumentForProcessing({
            userId: USER_A,
            documentId: DOCUMENT_ID,
          }),
        (error) =>
          error instanceof AppError &&
          error.statusCode === 500 &&
          error.code === 'DOCUMENT_STORAGE_CONFIGURATION_MISMATCH'
      );
      assert.deepEqual(calls.download, []);
      assert.deepEqual(calls.mutations, []);
    }
  });

  it('rejects a byte-length mismatch before checksum verification', async () => {
    const { service, calls } = makeService({
      document: makeDocument({ fileSizeBytes: BigInt(CONTENTS.length + 1) }),
    });

    await assert.rejects(
      () =>
        service.downloadDocumentForProcessing({
          userId: USER_A,
          documentId: DOCUMENT_ID,
        }),
      (error) =>
        error instanceof AppError &&
        error.statusCode === 502 &&
        error.code === 'DOCUMENT_SIZE_MISMATCH'
    );
    assert.deepEqual(calls.mutations, []);
  });

  it('rejects a SHA-256 checksum mismatch', async () => {
    const { service, calls } = makeService({
      document: makeDocument({
        checksumSha256: crypto.createHash('sha256').update('different bytes').digest('hex'),
      }),
    });

    await assert.rejects(
      () =>
        service.downloadDocumentForProcessing({
          userId: USER_A,
          documentId: DOCUMENT_ID,
        }),
      (error) =>
        error instanceof AppError &&
        error.statusCode === 502 &&
        error.code === 'DOCUMENT_CHECKSUM_MISMATCH'
    );
    assert.deepEqual(calls.mutations, []);
  });

  it('propagates a sanitized storage download failure without mutation', async () => {
    const storageError = new AppError('Failed to download document from private storage', 502, {
      code: 'STORAGE_DOWNLOAD_FAILED',
    });
    const { service, calls } = makeService({
      downloadImpl: async () => {
        throw storageError;
      },
    });

    await assert.rejects(
      () =>
        service.downloadDocumentForProcessing({
          userId: USER_A,
          documentId: DOCUMENT_ID,
        }),
      (error) => error === storageError
    );
    assert.deepEqual(calls.mutations, []);
    assert.deepEqual(calls.signedDownload, []);
  });
});
