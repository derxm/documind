/**
 * Tests for src/services/document.service.js
 *
 * Uses Node.js built-in test runner with mocked Prisma and storage dependencies.
 * Run: node --test src/tests/document.service.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Provide safe test defaults before importing modules that validate env.js
process.env.NODE_ENV ??= 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/documind_ai_test';
process.env.JWT_ACCESS_SECRET ??= 'test_jwt_access_secret_with_at_least_32_characters';
process.env.SUPABASE_URL ??= 'https://testproject.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key-for-unit-tests';
process.env.SUPABASE_STORAGE_BUCKET ??= 'documind-documents';

const { createDocumentService, toDocumentDto } = await import('../services/document.service.js');
const { AppError } = await import('../utils/AppError.js');

const USER_A_ID = '550e8400-e29b-41d4-a716-446655440000';
const USER_B_ID = '660e8400-e29b-41d4-a716-446655440099';

function makeSampleFile(overrides = {}) {
  const buffer = overrides.buffer ?? Buffer.from('%PDF-1.4\nSample content');
  return {
    originalname: 'Lecture Notes (Final).pdf',
    mimetype: 'application/pdf',
    buffer,
    size: buffer.length,
    ...overrides,
  };
}

function makeMockDeps({
  uploadImpl,
  deleteImpl,
  createImpl,
  loggerErrorImpl,
} = {}) {
  const calls = {
    upload: [],
    delete: [],
    create: [],
    loggerError: [],
  };

  const storageService = {
    uploadObject: async (args) => {
      calls.upload.push(args);
      if (uploadImpl) return uploadImpl(args);
      return {
        storageProvider: 'SUPABASE',
        storageBucket: 'documind-documents',
        storageKey: args.storageKey,
      };
    },
    deleteObject: async (key) => {
      calls.delete.push(key);
      if (deleteImpl) return deleteImpl(key);
      return { deleted: true, alreadyMissing: false };
    },
  };

  const prismaClient = {
    document: {
      create: async (args) => {
        calls.create.push(args);
        if (createImpl) return createImpl(args);
        const now = new Date('2026-12-16T12:00:00.000Z');
        return {
          ...args.data,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
      },
    },
  };

  const logger = {
    error: (...args) => {
      calls.loggerError.push(args);
      if (loggerErrorImpl) loggerErrorImpl(...args);
    },
  };

  const service = createDocumentService({ prismaClient, storageService, logger });
  return { service, calls };
}

describe('document.service — uploadDocument success', () => {
  it('uploads to Supabase, persists Prisma record, and returns a safe DTO', async () => {
    const { service, calls } = makeMockDeps();
    const file = makeSampleFile({
      originalname: '../../secret/../../Lecture Notes (Final).pdf',
    });

    const expectedChecksum = crypto
      .createHash('sha256')
      .update(file.buffer)
      .digest('hex');

    const dto = await service.uploadDocument({ userId: USER_A_ID, file });

    assert.equal(calls.upload.length, 1);
    assert.equal(calls.create.length, 1);
    assert.equal(calls.delete.length, 0);

    const uploadArg = calls.upload[0];
    assert.ok(Buffer.isBuffer(uploadArg.buffer));
    assert.equal(uploadArg.buffer.equals(file.buffer), true);
    assert.equal(uploadArg.mimeType, 'application/pdf');
    assert.match(
      uploadArg.storageKey,
      new RegExp(`^users/${USER_A_ID}/documents/[0-9a-f-]{36}/\\d+-Lecture-Notes-Final\\.pdf$`)
    );

    const dbData = calls.create[0].data;
    assert.match(dbData.id, /^[0-9a-f-]{36}$/);
    assert.equal(dbData.userId, USER_A_ID);
    assert.equal(dbData.originalName, 'Lecture-Notes-Final.pdf');
    assert.equal(dbData.storageKey, uploadArg.storageKey);
    assert.equal(dbData.storageProvider, 'SUPABASE');
    assert.equal(dbData.storageBucket, 'documind-documents');
    assert.equal(dbData.mimeType, 'application/pdf');
    assert.equal(dbData.fileExtension, '.pdf');
    assert.equal(dbData.fileSizeBytes, BigInt(file.buffer.length));
    assert.equal(dbData.checksumSha256, expectedChecksum);
    assert.equal(dbData.processingStatus, 'PENDING');

    assert.deepEqual(dto, {
      id: dbData.id,
      originalName: 'Lecture-Notes-Final.pdf',
      mimeType: 'application/pdf',
      fileExtension: '.pdf',
      fileSizeBytes: file.buffer.length,
      processingStatus: 'PENDING',
      createdAt: '2026-12-16T12:00:00.000Z',
      updatedAt: '2026-12-16T12:00:00.000Z',
    });

    // Ensure internal storage and security fields are never exposed in DTO
    assert.equal('storageKey' in dto, false);
    assert.equal('storageBucket' in dto, false);
    assert.equal('storageProvider' in dto, false);
    assert.equal('checksumSha256' in dto, false);
    assert.equal('userId' in dto, false);
    assert.equal('deletedAt' in dto, false);
  });
});

describe('document.service — failure handling & validation', () => {
  it('rejects missing or invalid userId', async () => {
    const { service, calls } = makeMockDeps();
    await assert.rejects(
      () => service.uploadDocument({ userId: '', file: makeSampleFile() }),
      (err) => err instanceof AppError && err.statusCode === 401
    );
    await assert.rejects(
      () => service.uploadDocument({ userId: 'not-a-uuid', file: makeSampleFile() }),
      (err) => err instanceof AppError && err.statusCode === 401
    );
    assert.equal(calls.upload.length, 0);
    assert.equal(calls.create.length, 0);
  });

  it('rejects missing file', async () => {
    const { service, calls } = makeMockDeps();
    await assert.rejects(
      () => service.uploadDocument({ userId: USER_A_ID, file: null }),
      (err) => err instanceof AppError && err.code === 'FILE_MISSING'
    );
    assert.equal(calls.upload.length, 0);
  });

  it('rejects empty file buffer', async () => {
    const { service, calls } = makeMockDeps();
    await assert.rejects(
      () =>
        service.uploadDocument({
          userId: USER_A_ID,
          file: makeSampleFile({ buffer: Buffer.alloc(0), size: 0 }),
        }),
      (err) => err instanceof AppError && err.code === 'FILE_EMPTY'
    );
    assert.equal(calls.upload.length, 0);
  });

  it('prevents database creation if Supabase upload fails', async () => {
    const { service, calls } = makeMockDeps({
      uploadImpl: async () => {
        throw new AppError('Failed to store document in private storage', 502, {
          code: 'STORAGE_UPLOAD_FAILED',
        });
      },
    });

    await assert.rejects(
      () => service.uploadDocument({ userId: USER_A_ID, file: makeSampleFile() }),
      (err) => err instanceof AppError && err.code === 'STORAGE_UPLOAD_FAILED'
    );

    assert.equal(calls.upload.length, 1);
    assert.equal(calls.create.length, 0);
    assert.equal(calls.delete.length, 0);
  });

  it('triggers Supabase object cleanup when Prisma create fails and preserves original DB error', async () => {
    const dbError = new Error('Simulated DB insert failure');
    const { service, calls } = makeMockDeps({
      createImpl: async () => {
        throw dbError;
      },
    });

    await assert.rejects(
      () => service.uploadDocument({ userId: USER_A_ID, file: makeSampleFile() }),
      (err) => err === dbError
    );

    assert.equal(calls.upload.length, 1);
    assert.equal(calls.create.length, 1);
    assert.equal(calls.delete.length, 1);
    assert.equal(calls.delete[0], calls.upload[0].storageKey);
    assert.equal(calls.loggerError.length, 0);
  });

  it('preserves original database error and logs sanitized error if rollback cleanup also fails', async () => {
    const dbError = new Error('Original database failure');
    const { service, calls } = makeMockDeps({
      createImpl: async () => {
        throw dbError;
      },
      deleteImpl: async () => {
        throw new AppError('Failed to delete document from storage', 502, {
          code: 'STORAGE_DELETE_FAILED',
        });
      },
    });

    await assert.rejects(
      () => service.uploadDocument({ userId: USER_A_ID, file: makeSampleFile() }),
      (err) => err === dbError
    );

    assert.equal(calls.delete.length, 1);
    assert.equal(calls.loggerError.length, 1);
    const loggedMeta = calls.loggerError[0][1];
    assert.equal(loggedMeta.code, 'STORAGE_DELETE_FAILED');
    assert.equal('storageKey' in loggedMeta, false);
  });

  it('rejects unsafe BigInt fileSizeBytes values in toDocumentDto', () => {
    assert.throws(
      () =>
        toDocumentDto({
          id: 'doc-1',
          originalName: 'test.pdf',
          mimeType: 'application/pdf',
          fileExtension: '.pdf',
          fileSizeBytes: BigInt(Number.MAX_SAFE_INTEGER) + 1n,
          processingStatus: 'PENDING',
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      (err) => err instanceof AppError && err.code === 'UNSAFE_FILE_SIZE'
    );
  });
});

describe('document.service — user isolation', () => {
  it('uses supplied authenticated userId and ignores any untrusted userId on file object', async () => {
    const { service, calls } = makeMockDeps();
    const untrustedFile = makeSampleFile({ userId: USER_B_ID });

    await service.uploadDocument({ userId: USER_A_ID, file: untrustedFile });

    assert.ok(calls.upload[0].storageKey.startsWith(`users/${USER_A_ID}/documents/`));
    assert.equal(calls.create[0].data.userId, USER_A_ID);
    assert.notEqual(calls.create[0].data.userId, USER_B_ID);
  });
});
