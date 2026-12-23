/**
 * Tests for individual document retrieval and signed downloads.
 *
 * Uses mocked Prisma/storage dependencies and in-process Express HTTP routes.
 * Run: node --test src/tests/document.retrieve-download.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/documind_ai_test';
process.env.JWT_ACCESS_SECRET ??= 'test_jwt_access_secret_with_at_least_32_characters';
process.env.SUPABASE_URL ??= 'https://testproject.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key-for-unit-tests';
process.env.SUPABASE_STORAGE_BUCKET ??= 'documind-documents';

const { default: prodApp } = await import('../app.js');
const { createDocumentService } = await import('../services/document.service.js');
const {
  createDownloadDocumentController,
  createGetDocumentController,
  createListDocumentsController,
  createUploadDocumentController,
} = await import('../controllers/document.controller.js');
const { createDocumentRouter } = await import('../routes/document.routes.js');
const { notFoundHandler, errorHandler } = await import('../middleware/errorHandler.js');
const { AppError } = await import('../utils/AppError.js');

const USER_A = '550e8400-e29b-41d4-a716-446655440000';
const USER_B = '660e8400-e29b-41d4-a716-446655440099';
const DOCUMENT_ID = '111e8400-e29b-41d4-a716-446655440001';
const STORAGE_KEY = `users/${USER_A}/documents/${DOCUMENT_ID}/lecture.pdf`;
const STORAGE_BUCKET = 'documind-documents';

function makeDocument(overrides = {}) {
  const now = new Date('2026-12-16T12:00:00.000Z');
  return {
    id: DOCUMENT_ID,
    userId: USER_A,
    originalName: 'Lecture-Notes.pdf',
    storageKey: STORAGE_KEY,
    storageProvider: 'SUPABASE',
    storageBucket: STORAGE_BUCKET,
    mimeType: 'application/pdf',
    fileExtension: '.pdf',
    fileSizeBytes: 2048n,
    checksumSha256: 'internal-checksum',
    processingStatus: 'COMPLETED',
    processingError: null,
    pageCount: 1,
    wordCount: 10,
    characterCount: 50,
    extractedTextPreview: 'internal preview',
    summaryText: 'internal summary',
    processedAt: now,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function findOnlyMatchingOwnedActiveDocument(candidate) {
  return async ({ where }) => {
    if (!candidate) return null;
    return candidate.id === where.id &&
      candidate.userId === where.userId &&
      candidate.deletedAt === where.deletedAt
      ? candidate
      : null;
  };
}

function makeService({ document = makeDocument(), findFirstImpl, signImpl } = {}) {
  const calls = {
    findFirst: [],
    sign: [],
  };
  const prismaClient = {
    document: {
      findFirst: async (args) => {
        calls.findFirst.push(args);
        return findFirstImpl ? findFirstImpl(args) : document;
      },
    },
  };
  const storageService = {
    uploadObject: async () => ({}),
    deleteObject: async () => ({}),
    createSignedDownloadUrl: async (storageKey) => {
      calls.sign.push(storageKey);
      if (signImpl) return signImpl(storageKey);
      return { signedUrl: 'https://signed.example/download?token=short-lived', expiresIn: 60 };
    },
  };
  const service = createDocumentService({
    prismaClient,
    storageService,
    configuredStorageBucket: STORAGE_BUCKET,
  });
  return { service, calls };
}

async function withServer(appInstance, fn) {
  const server = http.createServer(appInstance);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function makeRouteApp({ document, findFirstImpl, signImpl, authMiddleware, listController, uploadController } = {}) {
  const { service, calls } = makeService({ document, findFirstImpl, signImpl });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/documents',
    createDocumentRouter({
      authenticateMiddleware:
        authMiddleware ??
        ((req, _res, next) => {
          req.user = { id: USER_A };
          next();
        }),
      listController:
        listController ??
        createListDocumentsController(async () => ({
          documents: [],
          pagination: {
            page: 1,
            limit: 10,
            totalCount: 0,
            totalPages: 0,
            hasNextPage: false,
            hasPreviousPage: false,
          },
          statistics: { total: 0, processed: 0, processing: 0, failed: 0 },
        })),
      uploadController:
        uploadController ??
        createUploadDocumentController(async () => ({
          id: DOCUMENT_ID,
          originalName: 'upload.pdf',
          mimeType: 'application/pdf',
          fileExtension: '.pdf',
          fileSizeBytes: 12,
          processingStatus: 'PENDING',
          createdAt: '2026-12-16T12:00:00.000Z',
          updatedAt: '2026-12-16T12:00:00.000Z',
        })),
      getController: createGetDocumentController(service.getDocument),
      downloadController: createDownloadDocumentController(service.createDocumentDownloadUrl),
    })
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  return { app, calls };
}

describe('document service — retrieval', () => {
  it('retrieves an owned active document using an ownership-scoped query and safe DTO', async () => {
    const { service, calls } = makeService();
    const result = await service.getDocument({ userId: USER_A, documentId: DOCUMENT_ID });

    assert.deepEqual(calls.findFirst, [{
      where: { id: DOCUMENT_ID, userId: USER_A, deletedAt: null },
    }]);
    assert.deepEqual(result, {
      id: DOCUMENT_ID,
      originalName: 'Lecture-Notes.pdf',
      mimeType: 'application/pdf',
      fileExtension: '.pdf',
      fileSizeBytes: 2048,
      processingStatus: 'COMPLETED',
      createdAt: '2026-12-16T12:00:00.000Z',
      updatedAt: '2026-12-16T12:00:00.000Z',
    });
    for (const field of [
      'storageKey', 'storageBucket', 'storageProvider', 'checksumSha256',
      'userId', 'deletedAt', 'processingError', 'pageCount', 'wordCount',
      'characterCount', 'extractedTextPreview', 'summaryText', 'processedAt',
    ]) {
      assert.equal(field in result, false, `${field} must not be exposed`);
    }
  });

  it('returns the same 404 for missing, another-user, and soft-deleted documents', async () => {
    const cases = [
      { label: 'missing', candidate: null },
      { label: 'another user', candidate: makeDocument({ userId: USER_B }) },
      { label: 'soft deleted', candidate: makeDocument({ deletedAt: new Date() }) },
    ];
    let firstError;
    for (const { label, candidate } of cases) {
      const { service } = makeService({
        findFirstImpl: findOnlyMatchingOwnedActiveDocument(candidate),
      });
      await assert.rejects(
        () => service.getDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
        (error) => {
          assert.equal(error.statusCode, 404, label);
          assert.equal(error.code, 'DOCUMENT_NOT_FOUND', label);
          if (!firstError) firstError = { message: error.message, code: error.code };
          else assert.deepEqual({ message: error.message, code: error.code }, firstError);
          return true;
        }
      );
    }
  });

  it('rejects invalid IDs before querying Prisma', async () => {
    const { service, calls } = makeService();
    await assert.rejects(
      () => service.getDocument({ userId: USER_A, documentId: 'not-a-uuid' }),
      (error) => error instanceof AppError && error.statusCode === 400 && error.code === 'INVALID_DOCUMENT_ID'
    );
    await assert.rejects(
      () => service.getDocument({ userId: 'not-a-uuid', documentId: DOCUMENT_ID }),
      (error) => error instanceof AppError && error.statusCode === 401
    );
    assert.equal(calls.findFirst.length, 0);
  });
});

describe('document service — signed downloads', () => {
  it('signs only the database-derived key and returns only URL and expiry', async () => {
    const { service, calls } = makeService();
    const result = await service.createDocumentDownloadUrl({
      userId: USER_A,
      documentId: DOCUMENT_ID,
      storageKey: 'attacker-controlled-key',
    });

    assert.deepEqual(calls.findFirst[0].where, {
      id: DOCUMENT_ID,
      userId: USER_A,
      deletedAt: null,
    });
    assert.deepEqual(calls.sign, [STORAGE_KEY]);
    assert.deepEqual(result, {
      url: 'https://signed.example/download?token=short-lived',
      expiresIn: 60,
    });
    assert.deepEqual(Object.keys(result).sort(), ['expiresIn', 'url']);
  });

  it('does not call storage for missing, other-user, or soft-deleted documents', async () => {
    const cases = [
      { label: 'missing', candidate: null },
      { label: 'another user', candidate: makeDocument({ userId: USER_B }) },
      { label: 'soft deleted', candidate: makeDocument({ deletedAt: new Date() }) },
    ];
    for (const { label, candidate } of cases) {
      const { service, calls } = makeService({
        findFirstImpl: findOnlyMatchingOwnedActiveDocument(candidate),
      });
      await assert.rejects(
        () => service.createDocumentDownloadUrl({ userId: USER_A, documentId: DOCUMENT_ID }),
        (error) => error instanceof AppError && error.statusCode === 404 && error.code === 'DOCUMENT_NOT_FOUND',
        label
      );
      assert.equal(calls.sign.length, 0, label);
    }
  });

  it('fails closed for mismatched provider or bucket', async () => {
    for (const document of [
      makeDocument({ storageProvider: 'OTHER' }),
      makeDocument({ storageBucket: 'different-bucket' }),
    ]) {
      const { service, calls } = makeService({ document });
      await assert.rejects(
        () => service.createDocumentDownloadUrl({ userId: USER_A, documentId: DOCUMENT_ID }),
        (error) =>
          error instanceof AppError &&
          error.statusCode === 500 &&
          error.code === 'DOCUMENT_STORAGE_CONFIGURATION_MISMATCH'
      );
      assert.equal(calls.sign.length, 0);
    }
  });

  it('propagates existing missing-object and signing-failure errors', async () => {
    const missing = new AppError('Document file was not found in storage', 404, {
      code: 'STORAGE_OBJECT_NOT_FOUND',
    });
    const { service: missingService } = makeService({
      signImpl: async () => {
        throw missing;
      },
    });
    await assert.rejects(
      () => missingService.createDocumentDownloadUrl({ userId: USER_A, documentId: DOCUMENT_ID }),
      (error) => error === missing && error.statusCode === 404
    );

    const failure = new AppError('Failed to generate document download URL', 502, {
      code: 'STORAGE_SIGNED_URL_FAILED',
    });
    const { service: failedService } = makeService({
      signImpl: async () => {
        throw failure;
      },
    });
    await assert.rejects(
      () => failedService.createDocumentDownloadUrl({ userId: USER_A, documentId: DOCUMENT_ID }),
      (error) => error === failure && error.statusCode === 502
    );
  });
});

describe('document retrieval and download routes — HTTP integration', () => {
  it('returns the document DTO for an authenticated request', async () => {
    const { app } = makeRouteApp();
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}`);
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.status, 'success');
      assert.equal(body.data.document.id, DOCUMENT_ID);
      assert.equal('storageKey' in body.data.document, false);
      assert.equal('userId' in body.data.document, false);
    });
  });

  it('returns only the signed URL and expiry, with no-store caching, and ignores supplied keys', async () => {
    const { app, calls } = makeRouteApp();
    await withServer(app, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/documents/${DOCUMENT_ID}/download?storageKey=attacker-key`
      );
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(body, {
        status: 'success',
        data: {
          download: {
            url: 'https://signed.example/download?token=short-lived',
            expiresIn: 60,
          },
        },
      });
      assert.deepEqual(calls.sign, [STORAGE_KEY]);
    });
  });

  it('rejects unauthenticated retrieval and download requests', async () => {
    await withServer(prodApp, async (baseUrl) => {
      for (const path of [
        `/api/documents/${DOCUMENT_ID}`,
        `/api/documents/${DOCUMENT_ID}/download`,
      ]) {
        const response = await fetch(`${baseUrl}${path}`);
        const body = await response.json();
        assert.equal(response.status, 401);
        assert.equal(body.code, 'UNAUTHORIZED');
      }
    });
  });

  it('rejects invalid UUIDs before Prisma is called', async () => {
    const { app, calls } = makeRouteApp();
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/documents/not-a-uuid`);
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.equal(body.code, 'VALIDATION_ERROR');
      assert.equal(calls.findFirst.length, 0);
    });
  });

  it('returns indistinguishable 404 responses for missing, other-user, and soft-deleted documents', async () => {
    const responses = [];
    const cases = [
      { label: 'missing', candidate: null },
      { label: 'another user', candidate: makeDocument({ userId: USER_B }) },
      { label: 'soft deleted', candidate: makeDocument({ deletedAt: new Date() }) },
    ];
    for (const { label, candidate } of cases) {
      const { app, calls } = makeRouteApp({
        findFirstImpl: findOnlyMatchingOwnedActiveDocument(candidate),
      });
      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}`);
        const body = await response.json();
        assert.equal(response.status, 404, label);
        responses.push({ code: body.code, message: body.message });
        assert.equal(calls.sign.length, 0, label);
      });
    }
    assert.deepEqual(responses[1], responses[0]);
    assert.deepEqual(responses[2], responses[0]);
  });

  it('keeps the existing listing and upload endpoints functional', async () => {
    const { app } = makeRouteApp();
    await withServer(app, async (baseUrl) => {
      const listResponse = await fetch(`${baseUrl}/api/documents`);
      const listBody = await listResponse.json();
      assert.equal(listResponse.status, 200);
      assert.equal(listBody.status, 'success');
      assert.deepEqual(listBody.data.documents, []);

      const form = new FormData();
      form.append(
        'file',
        new Blob([Buffer.from('%PDF-1.4\nvalid test PDF')], { type: 'application/pdf' }),
        'upload.pdf'
      );
      const uploadResponse = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        body: form,
      });
      assert.equal(uploadResponse.status, 201);
      assert.equal((await uploadResponse.json()).status, 'success');
    });
  });
});
