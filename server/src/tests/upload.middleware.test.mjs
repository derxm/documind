/**
 * Tests for src/middleware/upload.js
 *
 * Uses the Node.js built-in test runner (node:test + node:assert).
 * Uses a minimal in-process request harness — no network, no Supabase, no Prisma.
 *
 * Run:  node --require dotenv/config --test src/tests/upload.middleware.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';
import { Readable } from 'stream';
import os from 'os';
import fs from 'fs';

import {
  uploadMiddleware,
  handleMulterError,
  validateUploadedFile,
  MAX_FILE_SIZE_BYTES,
  UPLOAD_FIELD_NAME,
} from '../middleware/upload.js';
import { AppError } from '../utils/AppError.js';

const require = createRequire(import.meta.url);
const multer  = require('multer');

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

/** Minimal valid PDF buffer (starts with %PDF-). */
const VALID_PDF = Buffer.from('%PDF-1.4\nminimal test PDF content for upload middleware test');

/** Build a multipart/form-data request body for a single file part. */
function buildMultipartBody({ fieldname, filename, mimetype, content }) {
  const boundary = `----TestBoundary${Date.now()}`;
  const CRLF     = '\r\n';
  const header   = Buffer.from(
    `--${boundary}${CRLF}` +
    `Content-Disposition: form-data; name="${fieldname}"; filename="${filename}"${CRLF}` +
    `Content-Type: ${mimetype}${CRLF}` +
    CRLF
  );
  const footer = Buffer.from(`${CRLF}--${boundary}--${CRLF}`);
  return { body: Buffer.concat([header, content, footer]), boundary };
}

/** Build a mock Express request (Readable with .headers and .get()). */
function mockRequest({ body, boundary }) {
  const stream = Readable.from(body);
  stream.headers = {
    'content-type':   `multipart/form-data; boundary=${boundary}`,
    'content-length': String(body.length),
  };
  stream.get    = (name) => stream.headers[name.toLowerCase()];
  stream.method = 'POST';
  stream.url    = '/upload';
  return stream;
}

/** Stub Express response — never writes in these tests. */
function mockResponse() {
  return { status: () => ({ json: () => {} }), json: () => {} };
}

/**
 * Run a chain of Express middleware.
 *
 * Supports both regular (3-arg) and error (4-arg) middleware in the same chain.
 * Error middleware is invoked only when the previous step called next(err).
 *
 * Returns { req, res, error } where error is the last value passed to next().
 */
function runMiddlewares(chain, req, res) {
  return new Promise((resolve) => {
    let pending = [...chain];
    let currentError = undefined;

    function step(err) {
      currentError = err;
      if (pending.length === 0) {
        return resolve({ req, res, error: currentError });
      }
      const mw = pending.shift();
      try {
        if (mw.length === 4) {
          // Error middleware — only invoke if there is an error.
          if (currentError !== undefined) {
            mw(currentError, req, res, step);
          } else {
            // No error: skip error middleware and continue.
            step(undefined);
          }
        } else {
          // Regular middleware — invoke regardless of error state.
          if (currentError !== undefined) {
            // Error present but no error middleware to handle it yet — skip.
            step(currentError);
          } else {
            mw(req, res, step);
          }
        }
      } catch (thrown) {
        resolve({ req, res, error: thrown });
      }
    }

    step(undefined);
  });
}

// ---------------------------------------------------------------------------
// uploadMiddleware tests
// ---------------------------------------------------------------------------

describe('uploadMiddleware', () => {

  it('populates req.file for a valid single file upload', async () => {
    const { body, boundary } = buildMultipartBody({
      fieldname: 'file',
      filename:  'test.pdf',
      mimetype:  'application/pdf',
      content:   VALID_PDF,
    });
    const req = mockRequest({ body, boundary });

    const { error, req: out } = await runMiddlewares(
      [uploadMiddleware, handleMulterError],
      req,
      mockResponse(),
    );

    assert.strictEqual(error, undefined, `Expected no error, got: ${error?.message}`);
    assert.ok(out.file,                             'req.file should be populated');
    assert.strictEqual(out.file.fieldname,    'file');
    assert.strictEqual(out.file.originalname, 'test.pdf');
    assert.strictEqual(out.file.mimetype,     'application/pdf');
    assert.ok(Buffer.isBuffer(out.file.buffer),     'req.file.buffer should be a Buffer');
    assert.strictEqual(out.file.buffer.length, VALID_PDF.length);
  });

  it('uses memory storage — req.file has no path property', async () => {
    const { body, boundary } = buildMultipartBody({
      fieldname: 'file', filename: 'test.pdf', mimetype: 'application/pdf', content: VALID_PDF,
    });
    const { req: out } = await runMiddlewares(
      [uploadMiddleware, handleMulterError],
      mockRequest({ body, boundary }),
      mockResponse(),
    );
    assert.strictEqual(out.file?.path, undefined, 'Memory storage must not set a file path');
  });

  it('confirms no file is written to the temp directory', async () => {
    const before = fs.readdirSync(os.tmpdir()).length;
    const { body, boundary } = buildMultipartBody({
      fieldname: 'file', filename: 'test.pdf', mimetype: 'application/pdf', content: VALID_PDF,
    });
    await runMiddlewares(
      [uploadMiddleware, handleMulterError],
      mockRequest({ body, boundary }),
      mockResponse(),
    );
    const after = fs.readdirSync(os.tmpdir()).length;
    assert.strictEqual(after, before, 'No new files should appear in the temp directory');
  });

  it('rejects a file on an unexpected field name', async () => {
    const { body, boundary } = buildMultipartBody({
      fieldname: 'document',   // wrong field name
      filename:  'test.pdf',
      mimetype:  'application/pdf',
      content:   VALID_PDF,
    });
    const { error } = await runMiddlewares(
      [uploadMiddleware, handleMulterError],
      mockRequest({ body, boundary }),
      mockResponse(),
    );
    assert.ok(error instanceof AppError, `Expected AppError, got ${error?.constructor?.name}: ${error?.message}`);
    assert.strictEqual(error.code,       'UNEXPECTED_FIELD');
    assert.strictEqual(error.statusCode, 400);
  });

  it('rejects a file that exceeds the 10 MB size limit', async () => {
    const oversized = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1, 0x25);
    Buffer.from('%PDF-1.4\n').copy(oversized);
    const { body, boundary } = buildMultipartBody({
      fieldname: 'file', filename: 'big.pdf', mimetype: 'application/pdf', content: oversized,
    });
    const { error } = await runMiddlewares(
      [uploadMiddleware, handleMulterError],
      mockRequest({ body, boundary }),
      mockResponse(),
    );
    assert.ok(error instanceof AppError, `Expected AppError, got ${error?.constructor?.name}: ${error?.message}`);
    assert.strictEqual(error.code,       'FILE_TOO_LARGE');
    assert.strictEqual(error.statusCode, 413);
  });

});

// ---------------------------------------------------------------------------
// handleMulterError tests (called directly as a 4-arg error handler)
// ---------------------------------------------------------------------------

describe('handleMulterError', () => {

  /** Inject an error into the chain, run handleMulterError as a 4-arg handler. */
  function runWithError(err) {
    return runMiddlewares(
      [
        (_req, _res, next) => next(err),   // inject error
        handleMulterError,                  // 4-arg — will be invoked because error exists
      ],
      {},
      mockResponse(),
    );
  }

  it('passes non-Multer errors through unchanged', async () => {
    const original = new Error('Some downstream error');
    const { error } = await runWithError(original);
    assert.strictEqual(error, original);
  });

  it('maps LIMIT_FILE_SIZE to FILE_TOO_LARGE 413', async () => {
    const { error } = await runWithError(new multer.MulterError('LIMIT_FILE_SIZE'));
    assert.ok(error instanceof AppError, `Expected AppError, got ${error?.constructor?.name}`);
    assert.strictEqual(error.code,       'FILE_TOO_LARGE');
    assert.strictEqual(error.statusCode, 413);
  });

  it('maps LIMIT_FILE_COUNT to TOO_MANY_FILES 400', async () => {
    const { error } = await runWithError(new multer.MulterError('LIMIT_FILE_COUNT'));
    assert.ok(error instanceof AppError);
    assert.strictEqual(error.code,       'TOO_MANY_FILES');
    assert.strictEqual(error.statusCode, 400);
  });

  it('maps LIMIT_UNEXPECTED_FILE to UNEXPECTED_FIELD 400', async () => {
    const me = new multer.MulterError('LIMIT_UNEXPECTED_FILE');
    me.field  = 'wrongField';
    const { error } = await runWithError(me);
    assert.ok(error instanceof AppError);
    assert.strictEqual(error.code,       'UNEXPECTED_FIELD');
    assert.strictEqual(error.statusCode, 400);
  });

  it('maps LIMIT_PART_COUNT to TOO_MANY_PARTS 400', async () => {
    const { error } = await runWithError(new multer.MulterError('LIMIT_PART_COUNT'));
    assert.ok(error instanceof AppError);
    assert.strictEqual(error.code,       'TOO_MANY_PARTS');
    assert.strictEqual(error.statusCode, 400);
  });

  it('maps LIMIT_FIELD_COUNT to TOO_MANY_PARTS 400', async () => {
    const { error } = await runWithError(new multer.MulterError('LIMIT_FIELD_COUNT'));
    assert.ok(error instanceof AppError);
    assert.strictEqual(error.code,       'TOO_MANY_PARTS');
    assert.strictEqual(error.statusCode, 400);
  });

  it('maps unknown Multer codes to INVALID_MULTIPART 400', async () => {
    const { error } = await runWithError(new multer.MulterError('LIMIT_FIELD_KEY'));
    assert.ok(error instanceof AppError);
    assert.strictEqual(error.code,       'INVALID_MULTIPART');
    assert.strictEqual(error.statusCode, 400);
  });

});

// ---------------------------------------------------------------------------
// validateUploadedFile tests
// ---------------------------------------------------------------------------

describe('validateUploadedFile', () => {

  it('passes when req.file is populated with a non-empty buffer', async () => {
    const req = { file: { size: 100, buffer: Buffer.from('x') } };
    const { error } = await runMiddlewares([validateUploadedFile], req, mockResponse());
    assert.strictEqual(error, undefined);
  });

  it('returns FILE_MISSING when req.file is absent', async () => {
    const { error } = await runMiddlewares([validateUploadedFile], {}, mockResponse());
    assert.ok(error instanceof AppError);
    assert.strictEqual(error.code,       'FILE_MISSING');
    assert.strictEqual(error.statusCode, 400);
  });

  it('returns FILE_EMPTY when req.file.size is 0', async () => {
    const req = { file: { size: 0, buffer: Buffer.alloc(0) } };
    const { error } = await runMiddlewares([validateUploadedFile], req, mockResponse());
    assert.ok(error instanceof AppError);
    assert.strictEqual(error.code,       'FILE_EMPTY');
    assert.strictEqual(error.statusCode, 400);
  });

});

// ---------------------------------------------------------------------------
// Integration: validateDocument rejects invalid content before storage
// ---------------------------------------------------------------------------

describe('validateUploadedFile + validateDocument integration', () => {

  it('invalid document is caught before any storage call could be made', async () => {
    // A file that passes Multer but fails magic-byte validation.
    const fakeContent = Buffer.from('This is not a real PDF file content at all');
    const { body, boundary } = buildMultipartBody({
      fieldname: 'file',
      filename:  'fake.pdf',
      mimetype:  'application/pdf',
      content:   fakeContent,
    });
    const req = mockRequest({ body, boundary });

    // Multer + file-present guard should both pass.
    const { error: middlewareError, req: outReq } = await runMiddlewares(
      [uploadMiddleware, handleMulterError, validateUploadedFile],
      req,
      mockResponse(),
    );
    assert.strictEqual(middlewareError, undefined, `Middleware error: ${middlewareError?.message}`);
    assert.ok(outReq.file, 'req.file should be populated after valid multipart parsing');

    // Content validation must reject the file before any storage operation.
    const { validateDocument } = await import('../utils/documentValidation.js');
    let caught;
    try { validateDocument(outReq.file); } catch (e) { caught = e; }

    assert.ok(caught instanceof AppError,
      `Expected AppError from validateDocument, got: ${caught?.constructor?.name}`);
    assert.strictEqual(caught.code,       'INVALID_FILE_CONTENT');
    assert.strictEqual(caught.statusCode, 400);
  });

});

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

describe('upload constants', () => {
  it('MAX_FILE_SIZE_BYTES is 10 MB', () => {
    assert.strictEqual(MAX_FILE_SIZE_BYTES, 10 * 1024 * 1024);
  });
  it('UPLOAD_FIELD_NAME is "file"', () => {
    assert.strictEqual(UPLOAD_FIELD_NAME, 'file');
  });
});
