/**
 * Tests for authenticated document deletion.
 *
 * Uses mocked Prisma/storage dependencies and in-process Express HTTP routes.
 * Run: node --test src/tests/document.delete.test.mjs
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
const { supabase } = await import('../config/supabase.js');
const { deleteObject } = await import('../services/storage.service.js');
const {
  createDeleteDocumentController,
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
  return {
    id: DOCUMENT_ID,
    userId: USER_A,
    storageKey: STORAGE_KEY,
    storageProvider: 'SUPABASE',
    storageBucket: STORAGE_BUCKET,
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

function makeService({
  document = makeDocument(),
  findFirstImpl,
  deleteImpl,
  updateManyImpl,
} = {}) {
  const calls = {
    findFirst: [],
    deleteObject: [],
    updateMany: [],
    events: [],
  };
  let currentDocument = document;
  const prismaClient = {
    document: {
      findFirst: async (args) => {
        calls.findFirst.push(args);
        if (findFirstImpl) return findFirstImpl(args);
        if (
          !currentDocument ||
          currentDocument.id !== args.where.id ||
          currentDocument.userId !== args.where.userId ||
          currentDocument.deletedAt !== args.where.deletedAt
        ) {
          return null;
        }
        return currentDocument;
      },
      updateMany: async (args) => {
        calls.events.push('database-update');
        calls.updateMany.push(args);
        if (updateManyImpl) return updateManyImpl(args);
        if (
          !currentDocument ||
          currentDocument.id !== args.where.id ||
          currentDocument.userId !== args.where.userId ||
          currentDocument.deletedAt !== args.where.deletedAt
        ) {
          return { count: 0 };
        }
        currentDocument = { ...currentDocument, deletedAt: args.data.deletedAt };
        return { count: 1 };
      },
    },
  };
  const storageService = {
    uploadObject: async () => ({}),
    deleteObject: async (storageKey) => {
      calls.events.push('storage-delete');
      calls.deleteObject.push(storageKey);
      if (deleteImpl) return deleteImpl(storageKey);
      return { deleted: true, alreadyMissing: false };
    },
    createSignedDownloadUrl: async () => ({
      signedUrl: 'https://signed.example/download',
      expiresIn: 60,
    }),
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

function makeRouteApp({
  document,
  findFirstImpl,
  deleteImpl,
  updateManyImpl,
  authMiddleware,
} = {}) {
  const { service, calls } = makeService({
    document,
    findFirstImpl,
    deleteImpl,
    updateManyImpl,
  });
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
      deleteController: createDeleteDocumentController(service.deleteDocument),
      listController: createListDocumentsController(async () => ({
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
      getController: createGetDocumentController(async () => ({
        id: DOCUMENT_ID,
        originalName: 'Lecture-Notes.pdf',
        mimeType: 'application/pdf',
      })),
      downloadController: createDownloadDocumentController(async () => ({
        url: 'https://signed.example/download',
        expiresIn: 60,
      })),
      uploadController: createUploadDocumentController(async () => ({
        id: DOCUMENT_ID,
        originalName: 'upload.pdf',
        mimeType: 'application/pdf',
      })),
    })
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  return { app, calls };
}

describe('document service — deleteDocument', () => {
  it('deletes the database-derived object before conditionally soft-deleting the document', async () => {
    const { service, calls } = makeService();
    const result = await service.deleteDocument({
      userId: USER_A,
      documentId: DOCUMENT_ID,
      storageKey: 'request-supplied-key',
    });

    assert.deepEqual(calls.findFirst, [{
      where: { id: DOCUMENT_ID, userId: USER_A, deletedAt: null },
    }]);
    assert.deepEqual(calls.deleteObject, [STORAGE_KEY]);
    assert.deepEqual(calls.events, ['storage-delete', 'database-update']);
    assert.deepEqual(calls.updateMany[0].where, {
      id: DOCUMENT_ID,
      userId: USER_A,
      deletedAt: null,
    });
    assert.ok(calls.updateMany[0].data.deletedAt instanceof Date);
    assert.deepEqual(result, { documentId: DOCUMENT_ID, deleted: true });
  });

  it('returns the same 404 for missing, another-user, and already soft-deleted documents', async () => {
    const cases = [
      { label: 'missing', candidate: null },
      { label: 'another user', candidate: makeDocument({ userId: USER_B }) },
      { label: 'already soft-deleted', candidate: makeDocument({ deletedAt: new Date() }) },
    ];
    let firstResponse;
    for (const { label, candidate } of cases) {
      const { service, calls } = makeService({
        findFirstImpl: findOnlyMatchingOwnedActiveDocument(candidate),
      });
      await assert.rejects(
        () => service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
        (error) => {
          assert.equal(error.statusCode, 404, label);
          assert.equal(error.code, 'DOCUMENT_NOT_FOUND', label);
          const response = { message: error.message, code: error.code };
          if (!firstResponse) firstResponse = response;
          else assert.deepEqual(response, firstResponse);
          return true;
        }
      );
      assert.equal(calls.deleteObject.length, 0, label);
      assert.equal(calls.updateMany.length, 0, label);
    }
  });

  it('rejects invalid user and document UUIDs before database or storage access', async () => {
    const { service, calls } = makeService();
    await assert.rejects(
      () => service.deleteDocument({ userId: 'invalid-user', documentId: DOCUMENT_ID }),
      (error) => error instanceof AppError && error.statusCode === 401
    );
    await assert.rejects(
      () => service.deleteDocument({ userId: USER_A, documentId: 'invalid-document' }),
      (error) =>
        error instanceof AppError &&
        error.statusCode === 400 &&
        error.code === 'INVALID_DOCUMENT_ID'
    );
    assert.equal(calls.findFirst.length, 0);
    assert.equal(calls.deleteObject.length, 0);
    assert.equal(calls.updateMany.length, 0);
  });

  it('fails closed for mismatched provider or bucket', async () => {
    for (const document of [
      makeDocument({ storageProvider: 'OTHER' }),
      makeDocument({ storageBucket: 'different-bucket' }),
    ]) {
      const { service, calls } = makeService({ document });
      await assert.rejects(
        () => service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
        (error) =>
          error instanceof AppError &&
          error.statusCode === 500 &&
          error.code === 'DOCUMENT_STORAGE_CONFIGURATION_MISMATCH'
      );
      assert.equal(calls.deleteObject.length, 0);
      assert.equal(calls.updateMany.length, 0);
    }
  });

  it('does not update the database when storage deletion fails', async () => {
    const storageError = new AppError('Failed to delete document from storage', 502, {
      code: 'STORAGE_DELETE_FAILED',
    });
    const { service, calls } = makeService({
      deleteImpl: async () => {
        throw storageError;
      },
    });

    await assert.rejects(
      () => service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
      (error) => error === storageError
    );
    assert.deepEqual(calls.deleteObject, [STORAGE_KEY]);
    assert.equal(calls.updateMany.length, 0);
  });

  it('propagates a sanitized rejected Supabase error without soft-deleting the document', async (t) => {
    const sensitiveMessage = 'provider response exposes private-bucket/private-key';
    const logged = [];
    t.mock.method(console, 'error', (...args) => logged.push(args));
    t.mock.method(supabase.storage, 'from', () => ({
      remove: async () => {
        throw new Error(sensitiveMessage);
      },
    }));
    const { service, calls } = makeService({ deleteImpl: deleteObject });

    await assert.rejects(
      () => service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
      (error) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.statusCode, 502);
        assert.equal(error.code, 'STORAGE_DELETE_FAILED');
        assert.equal(error.message, 'Failed to delete document from storage');
        assert.equal(error.message.includes(sensitiveMessage), false);
        assert.equal(error.stack.includes(sensitiveMessage), false);
        return true;
      }
    );

    assert.deepEqual(calls.deleteObject, [STORAGE_KEY]);
    assert.equal(calls.updateMany.length, 0);
    assert.deepEqual(logged, []);
  });

  it('soft-deletes the record when storage reports the object was already missing', async () => {
    const { service, calls } = makeService({
      deleteImpl: async () => ({ deleted: true, alreadyMissing: true }),
    });
    const result = await service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID });

    assert.deepEqual(calls.events, ['storage-delete', 'database-update']);
    assert.equal(calls.updateMany.length, 1);
    assert.deepEqual(result, { documentId: DOCUMENT_ID, deleted: true });
  });

  it('returns 404 on a repeated request after the first deletion succeeds', async () => {
    const { service, calls } = makeService();
    const firstResult = await service.deleteDocument({
      userId: USER_A,
      documentId: DOCUMENT_ID,
    });
    assert.deepEqual(firstResult, { documentId: DOCUMENT_ID, deleted: true });

    await assert.rejects(
      () => service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
      (error) =>
        error instanceof AppError &&
        error.statusCode === 404 &&
        error.code === 'DOCUMENT_NOT_FOUND'
    );
    assert.equal(calls.findFirst.length, 2);
    assert.equal(calls.deleteObject.length, 1);
    assert.equal(calls.updateMany.length, 1);
  });

  it('propagates database update failures without restoring storage or reporting success', async () => {
    const databaseError = new Error('Simulated database update failure');
    let updateCount = 0;
    const { service, calls } = makeService({
      updateManyImpl: async () => {
        updateCount += 1;
        if (updateCount === 1) throw databaseError;
        return { count: 1 };
      },
      deleteImpl: async () => ({
        deleted: true,
        alreadyMissing: calls.deleteObject.length > 1,
      }),
    });

    await assert.rejects(
      () => service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
      (error) => error === databaseError
    );
    assert.equal(calls.updateMany.length, 1);

    const retry = await service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID });
    assert.deepEqual(retry, { documentId: DOCUMENT_ID, deleted: true });
    assert.deepEqual(calls.deleteObject, [STORAGE_KEY, STORAGE_KEY]);
  });

  it('returns 404 when the conditional update count is zero', async () => {
    const { service, calls } = makeService({
      updateManyImpl: async () => ({ count: 0 }),
    });
    await assert.rejects(
      () => service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
      (error) =>
        error instanceof AppError &&
        error.statusCode === 404 &&
        error.code === 'DOCUMENT_NOT_FOUND'
    );
    assert.deepEqual(calls.updateMany[0].where, {
      id: DOCUMENT_ID,
      userId: USER_A,
      deletedAt: null,
    });
  });

  it('allows at most one concurrent DELETE request to report success', async () => {
    let releaseLookups;
    const bothLookups = new Promise((resolve) => {
      releaseLookups = resolve;
    });
    let lookupCount = 0;
    let active = true;
    const { service, calls } = makeService({
      findFirstImpl: async () => {
        lookupCount += 1;
        if (lookupCount === 2) releaseLookups();
        await bothLookups;
        return active ? makeDocument() : null;
      },
      updateManyImpl: async () => {
        if (!active) return { count: 0 };
        active = false;
        return { count: 1 };
      },
    });

    const outcomes = await Promise.allSettled([
      service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
      service.deleteDocument({ userId: USER_A, documentId: DOCUMENT_ID }),
    ]);

    assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1);
    const rejection = outcomes.find((outcome) => outcome.status === 'rejected');
    assert.equal(rejection.reason.statusCode, 404);
    assert.equal(rejection.reason.code, 'DOCUMENT_NOT_FOUND');
    assert.equal(calls.updateMany.length, 2);
    assert.equal(calls.updateMany.filter((args) => args.where.deletedAt === null).length, 2);
  });
});

describe('DELETE /api/documents/:id — HTTP integration', () => {
  it('deletes an authenticated document and ignores request-supplied storage keys', async () => {
    const { app, calls } = makeRouteApp();
    await withServer(app, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/documents/${DOCUMENT_ID}?storageKey=query-key`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storageKey: 'body-key', userId: USER_B }),
        }
      );
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.deepEqual(body, {
        status: 'success',
        data: { documentId: DOCUMENT_ID, deleted: true },
      });
      assert.deepEqual(calls.deleteObject, [STORAGE_KEY]);
      assert.deepEqual(Object.keys(body.data).sort(), ['deleted', 'documentId']);
    });
  });

  it('rejects unauthenticated DELETE requests with 401', async () => {
    await withServer(prodApp, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}`, {
        method: 'DELETE',
      });
      const body = await response.json();
      assert.equal(response.status, 401);
      assert.equal(body.code, 'UNAUTHORIZED');
    });
  });

  it('rejects an invalid UUID before Prisma access', async () => {
    const { app, calls } = makeRouteApp();
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/documents/not-a-uuid`, {
        method: 'DELETE',
      });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.equal(body.code, 'VALIDATION_ERROR');
      assert.equal(calls.findFirst.length, 0);
      assert.equal(calls.deleteObject.length, 0);
    });
  });

  it('returns indistinguishable 404 responses for missing, other-user, and deleted documents', async () => {
    const responses = [];
    const cases = [
      { label: 'missing', candidate: null },
      { label: 'another user', candidate: makeDocument({ userId: USER_B }) },
      { label: 'already deleted', candidate: makeDocument({ deletedAt: new Date() }) },
    ];
    for (const { label, candidate } of cases) {
      const { app, calls } = makeRouteApp({
        findFirstImpl: findOnlyMatchingOwnedActiveDocument(candidate),
      });
      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}`, {
          method: 'DELETE',
        });
        const body = await response.json();
        assert.equal(response.status, 404, label);
        responses.push({ code: body.code, message: body.message });
        assert.equal(calls.deleteObject.length, 0, label);
        assert.equal(calls.updateMany.length, 0, label);
        assert.equal(calls.deleteObject.length, 0, label);
      });
    }
    assert.deepEqual(responses[1], responses[0]);
    assert.deepEqual(responses[2], responses[0]);
  });

  it('returns the generic storage error and leaves the database unchanged', async () => {
    const { app, calls } = makeRouteApp({
      deleteImpl: async () => {
        throw new AppError('Failed to delete document from storage', 502, {
          code: 'STORAGE_DELETE_FAILED',
        });
      },
    });
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}`, {
        method: 'DELETE',
      });
      const body = await response.json();
      assert.equal(response.status, 502);
      assert.equal(body.code, 'STORAGE_DELETE_FAILED');
      assert.equal(body.message, 'Failed to delete document from storage');
      assert.equal(calls.updateMany.length, 0);
      assert.equal(JSON.stringify(body).includes(STORAGE_KEY), false);
    });
  });

  it('keeps existing listing, upload, retrieval, and download routes functional', async () => {
    const { app } = makeRouteApp();
    await withServer(app, async (baseUrl) => {
      const listResponse = await fetch(`${baseUrl}/api/documents`);
      assert.equal(listResponse.status, 200);
      assert.equal((await listResponse.json()).status, 'success');

      const getResponse = await fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}`);
      assert.equal(getResponse.status, 200);
      assert.equal((await getResponse.json()).data.document.id, DOCUMENT_ID);

      const downloadResponse = await fetch(
        `${baseUrl}/api/documents/${DOCUMENT_ID}/download`
      );
      assert.equal(downloadResponse.status, 200);
      assert.equal((await downloadResponse.json()).data.download.expiresIn, 60);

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
