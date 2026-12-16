/**
 * Tests for GET /api/documents query validation, listing service, statistics, DTOs, and HTTP route.
 *
 * Uses Node.js built-in test runner with mocked Prisma dependencies.
 * Run: node --test src/tests/document.list.test.mjs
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
const { listDocumentsQuerySchema } = await import('../validators/document.validator.js');
const { createDocumentService } = await import('../services/document.service.js');
const { createDocumentRouter } = await import('../routes/document.routes.js');
const {
  createListDocumentsController,
  createUploadDocumentController,
} = await import('../controllers/document.controller.js');
const { notFoundHandler, errorHandler } = await import('../middleware/errorHandler.js');
const { AppError } = await import('../utils/AppError.js');

const USER_A = '550e8400-e29b-41d4-a716-446655440000';
const USER_B = '660e8400-e29b-41d4-a716-446655440099';

function makeDbDoc(overrides = {}) {
  const now = new Date('2026-12-16T12:00:00.000Z');
  return {
    id: '111e8400-e29b-41d4-a716-446655440001',
    userId: USER_A,
    originalName: 'Lecture-Notes.pdf',
    storageKey: `users/${USER_A}/documents/111/123-Lecture-Notes.pdf`,
    storageProvider: 'SUPABASE',
    storageBucket: 'documind-documents',
    mimeType: 'application/pdf',
    fileExtension: '.pdf',
    fileSizeBytes: 2048n,
    checksumSha256: 'abc123',
    processingStatus: 'COMPLETED',
    processingError: null,
    pageCount: null,
    wordCount: null,
    characterCount: null,
    extractedTextPreview: null,
    summaryText: null,
    processedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeMockPrisma({ rows = [], totalCount = rows.length, groupByRows = [] } = {}) {
  const calls = {
    findMany: [],
    count: [],
    groupBy: [],
  };

  const prismaClient = {
    document: {
      findMany: async (args) => {
        calls.findMany.push(args);
        return rows;
      },
      count: async (args) => {
        calls.count.push(args);
        return totalCount;
      },
      groupBy: async (args) => {
        calls.groupBy.push(args);
        return groupByRows;
      },
    },
  };

  const service = createDocumentService({
    prismaClient,
    storageService: {
      uploadObject: async () => ({}),
      deleteObject: async () => ({}),
    },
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

describe('listDocumentsQuerySchema — query validation', () => {
  it('applies expected defaults', () => {
    const parsed = listDocumentsQuerySchema.parse({});
    assert.deepEqual(parsed, {
      page: 1,
      limit: 10,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
  });

  it('accepts maximum limit of 50 and rejects 51 or < 1', () => {
    assert.equal(listDocumentsQuerySchema.parse({ limit: '50' }).limit, 50);
    assert.equal(listDocumentsQuerySchema.safeParse({ limit: '51' }).success, false);
    assert.equal(listDocumentsQuerySchema.safeParse({ limit: '0' }).success, false);
    assert.equal(listDocumentsQuerySchema.safeParse({ limit: '-2' }).success, false);
  });

  it('rejects invalid page values and unsafe pagination skip', () => {
    assert.equal(listDocumentsQuerySchema.safeParse({ page: '0' }).success, false);
    assert.equal(listDocumentsQuerySchema.safeParse({ page: '-1' }).success, false);
    assert.equal(listDocumentsQuerySchema.safeParse({ page: 'abc' }).success, false);
    assert.equal(
      listDocumentsQuerySchema.safeParse({ page: '1000000000', limit: '50' }).success,
      false
    );
  });

  it('treats empty or whitespace-only search as omitted and enforces max 100 chars', () => {
    assert.equal(listDocumentsQuerySchema.parse({ search: '' }).search, undefined);
    assert.equal(listDocumentsQuerySchema.parse({ search: '   ' }).search, undefined);
    assert.equal(listDocumentsQuerySchema.parse({ search: '  notes  ' }).search, 'notes');
    assert.equal(listDocumentsQuerySchema.parse({ search: 'a'.repeat(100) }).search.length, 100);
    assert.equal(listDocumentsQuerySchema.safeParse({ search: 'a'.repeat(101) }).success, false);
  });

  it('rejects invalid status, type, sortBy, and sortOrder values', () => {
    assert.equal(listDocumentsQuerySchema.safeParse({ status: 'Processed' }).success, false);
    assert.equal(listDocumentsQuerySchema.safeParse({ type: 'TXT' }).success, false);
    assert.equal(listDocumentsQuerySchema.safeParse({ sortBy: 'storageKey' }).success, false);
    assert.equal(listDocumentsQuerySchema.safeParse({ sortOrder: 'random' }).success, false);
  });
});

describe('document.service — listDocuments filtering & ownership', () => {
  it('enforces authenticated userId and deletedAt: null, ignoring untrusted query params', async () => {
    const { service, calls } = makeMockPrisma({ rows: [] });
    await service.listDocuments({
      userId: USER_A,
      query: { userId: USER_B, deletedAt: '2020-01-01', page: 1, limit: 10 },
    });

    assert.equal(calls.findMany[0].where.userId, USER_A);
    assert.equal(calls.findMany[0].where.deletedAt, null);
    assert.equal(calls.count[0].where.userId, USER_A);
    assert.equal(calls.count[0].where.deletedAt, null);
    assert.equal(calls.groupBy[0].where.userId, USER_A);
    assert.equal(calls.groupBy[0].where.deletedAt, null);
  });

  it('applies case-insensitive search, PDF/DOCX type mapping, and status filters', async () => {
    const { service, calls } = makeMockPrisma({ rows: [] });

    await service.listDocuments({
      userId: USER_A,
      query: { search: 'Lecture', type: 'PDF', status: 'COMPLETED' },
    });

    assert.deepEqual(calls.findMany[0].where, {
      userId: USER_A,
      deletedAt: null,
      originalName: { contains: 'Lecture', mode: 'insensitive' },
      fileExtension: '.pdf',
      processingStatus: 'COMPLETED',
    });

    await service.listDocuments({
      userId: USER_A,
      query: { type: 'DOCX', status: 'FAILED' },
    });

    assert.deepEqual(calls.findMany[1].where, {
      userId: USER_A,
      deletedAt: null,
      fileExtension: '.docx',
      processingStatus: 'FAILED',
    });
  });

  it('rejects missing or invalid userId', async () => {
    const { service } = makeMockPrisma();
    await assert.rejects(
      () => service.listDocuments({ userId: '', query: {} }),
      (err) => err instanceof AppError && err.statusCode === 401
    );
  });
});

describe('document.service — sorting, pagination, statistics & DTO', () => {
  it('supports all allowed sortBy fields with deterministic id: desc tie-breaker', async () => {
    const { service, calls } = makeMockPrisma({ rows: [] });

    await service.listDocuments({ userId: USER_A, query: { sortBy: 'createdAt', sortOrder: 'desc' } });
    await service.listDocuments({ userId: USER_A, query: { sortBy: 'createdAt', sortOrder: 'asc' } });
    await service.listDocuments({ userId: USER_A, query: { sortBy: 'originalName', sortOrder: 'asc' } });
    await service.listDocuments({ userId: USER_A, query: { sortBy: 'originalName', sortOrder: 'desc' } });
    await service.listDocuments({ userId: USER_A, query: { sortBy: 'fileSizeBytes', sortOrder: 'desc' } });

    assert.deepEqual(calls.findMany[0].orderBy, [{ createdAt: 'desc' }, { id: 'desc' }]);
    assert.deepEqual(calls.findMany[1].orderBy, [{ createdAt: 'asc' }, { id: 'desc' }]);
    assert.deepEqual(calls.findMany[2].orderBy, [{ originalName: 'asc' }, { id: 'desc' }]);
    assert.deepEqual(calls.findMany[3].orderBy, [{ originalName: 'desc' }, { id: 'desc' }]);
    assert.deepEqual(calls.findMany[4].orderBy, [{ fileSizeBytes: 'desc' }, { id: 'desc' }]);
  });

  it('computes skip, take, pagination metadata, and handles out-of-range pages', async () => {
    const { service, calls } = makeMockPrisma({
      rows: [makeDbDoc()],
      totalCount: 24,
      groupByRows: [],
    });

    const page2 = await service.listDocuments({
      userId: USER_A,
      query: { page: 2, limit: 10 },
    });

    assert.equal(calls.findMany[0].skip, 10);
    assert.equal(calls.findMany[0].take, 10);
    assert.deepEqual(page2.pagination, {
      page: 2,
      limit: 10,
      totalCount: 24,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });

    const outOfRange = makeMockPrisma({ rows: [], totalCount: 5 });
    const page9 = await outOfRange.service.listDocuments({
      userId: USER_A,
      query: { page: 9, limit: 10 },
    });
    assert.deepEqual(page9.documents, []);
    assert.deepEqual(page9.pagination, {
      page: 9,
      limit: 10,
      totalCount: 5,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: true,
    });
  });

  it('aggregates statistics via groupBy unaffected by filters and defaults missing statuses to 0', async () => {
    const { service, calls } = makeMockPrisma({
      rows: [makeDbDoc()],
      totalCount: 1,
      groupByRows: [
        { processingStatus: 'COMPLETED', _count: { _all: 12 } },
        { processingStatus: 'PENDING', _count: { _all: 2 } },
        { processingStatus: 'PROCESSING', _count: { _all: 3 } },
        // FAILED omitted intentionally to test 0 default
      ],
    });

    const res = await service.listDocuments({
      userId: USER_A,
      query: { search: 'narrow', status: 'COMPLETED', type: 'PDF', page: 1, limit: 5 },
    });

    assert.deepEqual(calls.groupBy[0], {
      by: ['processingStatus'],
      where: { userId: USER_A, deletedAt: null },
      _count: { _all: true },
    });

    assert.deepEqual(res.statistics, {
      total: 17,
      processed: 12,
      processing: 5,
      failed: 0,
    });
  });

  it('maps documents with toDocumentDto, converts BigInt, and excludes internal storage fields', async () => {
    const { service } = makeMockPrisma({
      rows: [makeDbDoc({ fileSizeBytes: 5_242_880n })],
      totalCount: 1,
    });

    const res = await service.listDocuments({ userId: USER_A, query: {} });
    const dto = res.documents[0];

    assert.equal(dto.fileSizeBytes, 5_242_880);
    assert.equal(typeof dto.fileSizeBytes, 'number');
    assert.equal('storageKey' in dto, false);
    assert.equal('storageBucket' in dto, false);
    assert.equal('storageProvider' in dto, false);
    assert.equal('checksumSha256' in dto, false);
    assert.equal('userId' in dto, false);
    assert.equal('deletedAt' in dto, false);
  });
});

describe('GET /api/documents — HTTP integration', () => {
  it('rejects unauthenticated GET /api/documents with 401', async () => {
    await withServer(prodApp, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/documents`);
      const body = await res.json();
      assert.equal(res.status, 401);
      assert.equal(body.code, 'UNAUTHORIZED');
    });
  });

  it('returns 200 with documents, pagination, and statistics for authenticated user', async () => {
    const { service } = makeMockPrisma({
      rows: [makeDbDoc()],
      totalCount: 1,
      groupByRows: [{ processingStatus: 'COMPLETED', _count: { _all: 1 } }],
    });

    const testApp = express();
    testApp.use(
      '/api/documents',
      createDocumentRouter({
        authenticateMiddleware: (req, _res, next) => {
          req.user = { id: USER_A };
          next();
        },
        listController: createListDocumentsController(service.listDocuments),
        uploadController: createUploadDocumentController(async () => ({})),
      })
    );
    testApp.use(notFoundHandler);
    testApp.use(errorHandler);

    await withServer(testApp, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/documents?page=1&limit=10&type=PDF`);
      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.status, 'success');
      assert.equal(body.data.documents.length, 1);
      assert.equal(body.data.pagination.totalCount, 1);
      assert.equal(body.data.statistics.processed, 1);

      // Invalid query -> 400 VALIDATION_ERROR
      const badRes = await fetch(`${baseUrl}/api/documents?limit=999`);
      const badBody = await badRes.json();
      assert.equal(badRes.status, 400);
      assert.equal(badBody.code, 'VALIDATION_ERROR');
    });
  });

  it('keeps POST /api/documents upload endpoint functional alongside GET /api/documents', async () => {
    const testApp = express();
    testApp.use(
      '/api/documents',
      createDocumentRouter({
        authenticateMiddleware: (req, _res, next) => {
          req.user = { id: USER_A };
          next();
        },
        listController: createListDocumentsController(async () => ({
          documents: [],
          pagination: { page: 1, limit: 10, totalCount: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
          statistics: { total: 0, processed: 0, processing: 0, failed: 0 },
        })),
        uploadController: createUploadDocumentController(async ({ userId, file }) => ({
          id: 'doc-1',
          originalName: file.originalname,
          mimeType: file.mimetype,
          fileExtension: '.pdf',
          fileSizeBytes: file.size,
          processingStatus: 'PENDING',
          createdAt: '2026-12-16T12:00:00.000Z',
          updatedAt: '2026-12-16T12:00:00.000Z',
        })),
      })
    );
    testApp.use(notFoundHandler);
    testApp.use(errorHandler);

    await withServer(testApp, async (baseUrl) => {
      const form = new FormData();
      form.append('file', new Blob([Buffer.from('%PDF-1.4\nok')], { type: 'application/pdf' }), 'ok.pdf');
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      assert.equal(res.status, 201);
    });
  });
});
