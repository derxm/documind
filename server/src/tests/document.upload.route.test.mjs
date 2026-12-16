/**
 * Integration tests for POST /api/documents controller and route middleware stack.
 *
 * Uses Node.js built-in test runner, Express, and native fetch/FormData.
 * Run: node --test src/tests/document.upload.route.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { zipSync, strToU8 } from 'fflate';

// Provide safe test defaults before importing env-dependent modules
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/documind_ai_test';
process.env.JWT_ACCESS_SECRET ??= 'test_jwt_access_secret_with_at_least_32_characters';
process.env.SUPABASE_URL ??= 'https://testproject.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key-for-unit-tests';
process.env.SUPABASE_STORAGE_BUCKET ??= 'documind-documents';

const { default: prodApp } = await import('../app.js');
const { createDocumentRouter } = await import('../routes/document.routes.js');
const { createUploadDocumentController } = await import('../controllers/document.controller.js');
const { notFoundHandler, errorHandler } = await import('../middleware/errorHandler.js');
const { AppError } = await import('../utils/AppError.js');

const AUTH_USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const SPOOFED_USER_ID = '999e8400-e29b-41d4-a716-446655440999';

function makeValidPdfBuffer() {
  return Buffer.from('%PDF-1.4\nValid test PDF content');
}

function makeValidDocxBuffer() {
  const uint8 = zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8('<w:document/>'),
  });
  return Buffer.from(uint8.buffer, uint8.byteOffset, uint8.byteLength);
}

function makePlainZipBuffer() {
  const uint8 = zipSync({ 'notes.txt': strToU8('plain zip') });
  return Buffer.from(uint8.buffer, uint8.byteOffset, uint8.byteLength);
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

function makeTestApp({ uploadServiceImpl, authMiddleware } = {}) {
  const calls = [];
  const defaultUploadService = async ({ userId, file }) => {
    calls.push({ userId, file });
    if (uploadServiceImpl) {
      return uploadServiceImpl({ userId, file });
    }
    return {
      id: '111e8400-e29b-41d4-a716-446655440001',
      originalName: file.originalname,
      mimeType: file.mimetype,
      fileExtension: file.originalname.endsWith('.docx') ? '.docx' : '.pdf',
      fileSizeBytes: file.size,
      processingStatus: 'PENDING',
      createdAt: '2026-12-16T12:00:00.000Z',
      updatedAt: '2026-12-16T12:00:00.000Z',
    };
  };

  const mockAuth =
    authMiddleware ??
    ((req, _res, next) => {
      req.user = {
        id: AUTH_USER_ID,
        email: 'user@example.com',
        fullName: 'Test User',
        status: 'ACTIVE',
      };
      next();
    });

  const testApp = express();
  testApp.use(
    '/api/documents',
    createDocumentRouter({
      authenticateMiddleware: mockAuth,
      uploadController: createUploadDocumentController(defaultUploadService),
    })
  );
  testApp.use(notFoundHandler);
  testApp.use(errorHandler);

  return { app: testApp, calls };
}

function buildFormData({ field = 'file', filename, mimeType, buffer, extraFields = {} }) {
  const form = new FormData();
  for (const [k, v] of Object.entries(extraFields)) {
    form.append(k, v);
  }
  if (buffer !== undefined) {
    form.append(field, new Blob([buffer], { type: mimeType }), filename);
  }
  return form;
}

describe('POST /api/documents — authentication & middleware ordering', () => {
  it('rejects unauthenticated requests with 401 before Multer processes the file', async () => {
    await withServer(prodApp, async (baseUrl) => {
      // Send an unexpected multipart field without auth: authenticate must reject first (401, not 400)
      const form = buildFormData({
        field: 'wrongField',
        filename: 'test.pdf',
        mimeType: 'application/pdf',
        buffer: makeValidPdfBuffer(),
      });

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        body: form,
      });
      const body = await res.json();

      assert.equal(res.status, 401);
      assert.equal(body.status, 'error');
      assert.equal(body.code, 'UNAUTHORIZED');
    });
  });

  it('derives userId exclusively from req.user.id and ignores body userId', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'notes.pdf',
        mimeType: 'application/pdf',
        buffer: makeValidPdfBuffer(),
        extraFields: { userId: SPOOFED_USER_ID },
      });

      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      assert.equal(res.status, 201);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].userId, AUTH_USER_ID);
      assert.notEqual(calls[0].userId, SPOOFED_USER_ID);
    });
  });
});

describe('POST /api/documents — successful uploads', () => {
  it('uploads a valid PDF, returns 201, and returns only the safe DTO', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'syllabus.pdf',
        mimeType: 'application/pdf',
        buffer: makeValidPdfBuffer(),
      });

      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();

      assert.equal(res.status, 201);
      assert.equal(body.status, 'success');
      assert.ok(body.data.document);
      assert.equal(body.data.document.originalName, 'syllabus.pdf');
      assert.equal(body.data.document.processingStatus, 'PENDING');
      assert.equal('storageKey' in body.data.document, false);
      assert.equal('storageBucket' in body.data.document, false);
      assert.equal('checksumSha256' in body.data.document, false);
      assert.equal(calls.length, 1);
    });
  });

  it('uploads a valid DOCX and returns 201', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'report.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: makeValidDocxBuffer(),
      });

      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();

      assert.equal(res.status, 201);
      assert.equal(body.status, 'success');
      assert.equal(body.data.document.originalName, 'report.docx');
      assert.equal(calls.length, 1);
    });
  });
});

describe('POST /api/documents — invalid uploads rejected before service', () => {
  it('rejects missing file with 400 FILE_MISSING', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        body: new FormData(),
      });
      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.code, 'FILE_MISSING');
      assert.equal(calls.length, 0);
    });
  });

  it('rejects empty file with 400 FILE_EMPTY', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'empty.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.alloc(0),
      });
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.code, 'FILE_EMPTY');
      assert.equal(calls.length, 0);
    });
  });

  it('rejects unsupported file extension with 400 UNSUPPORTED_FILE_TYPE', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('hello world'),
      });
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.code, 'UNSUPPORTED_FILE_TYPE');
      assert.equal(calls.length, 0);
    });
  });

  it('rejects invalid PDF magic bytes with 400 INVALID_FILE_CONTENT', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'fake.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('NOT_A_PDF_HEADER'),
      });
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.code, 'INVALID_FILE_CONTENT');
      assert.equal(calls.length, 0);
    });
  });

  it('rejects plain ZIP renamed to .docx with 400 INVALID_DOCX_STRUCTURE', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'fake.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: makePlainZipBuffer(),
      });
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.code, 'INVALID_DOCX_STRUCTURE');
      assert.equal(calls.length, 0);
    });
  });

  it('rejects oversized file (>10 MB) with 413 FILE_TOO_LARGE', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 0x20);
      Buffer.from('%PDF-1.4\n').copy(oversized);
      const form = buildFormData({
        filename: 'huge.pdf',
        mimeType: 'application/pdf',
        buffer: oversized,
      });
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();
      assert.equal(res.status, 413);
      assert.equal(body.code, 'FILE_TOO_LARGE');
      assert.equal(calls.length, 0);
    });
  });

  it('rejects unexpected multipart field name with 400 UNEXPECTED_FIELD', async () => {
    const { app, calls } = makeTestApp();
    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        field: 'document',
        filename: 'notes.pdf',
        mimeType: 'application/pdf',
        buffer: makeValidPdfBuffer(),
      });
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.code, 'UNEXPECTED_FIELD');
      assert.equal(calls.length, 0);
    });
  });
});

describe('POST /api/documents — centralized error handling', () => {
  it('propagates AppError from document service cleanly', async () => {
    const { app } = makeTestApp({
      uploadServiceImpl: async () => {
        throw new AppError('Failed to store document in private storage', 502, {
          code: 'STORAGE_UPLOAD_FAILED',
        });
      },
    });

    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'notes.pdf',
        mimeType: 'application/pdf',
        buffer: makeValidPdfBuffer(),
      });
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();
      assert.equal(res.status, 502);
      assert.equal(body.code, 'STORAGE_UPLOAD_FAILED');
      assert.equal(body.stack, undefined);
    });
  });

  it('masks unexpected non-operational errors with 500 Internal server error', async () => {
    const { app } = makeTestApp({
      uploadServiceImpl: async () => {
        throw new Error('Sensitive internal DB connection string');
      },
    });

    await withServer(app, async (baseUrl) => {
      const form = buildFormData({
        filename: 'notes.pdf',
        mimeType: 'application/pdf',
        buffer: makeValidPdfBuffer(),
      });
      const res = await fetch(`${baseUrl}/api/documents`, { method: 'POST', body: form });
      const body = await res.json();
      assert.equal(res.status, 500);
      assert.equal(body.message, 'Internal server error');
      assert.equal(JSON.stringify(body).includes('Sensitive'), false);
    });
  });
});
