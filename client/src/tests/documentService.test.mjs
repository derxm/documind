/**
 * Tests for client/src/utils/documentMapper.js and client/src/services/documentService.js
 *
 * Uses Node.js built-in test runner (no new testing dependencies introduced).
 * Run: node --test src/tests/documentService.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { mapBackendDocumentToUi } from '../utils/documentMapper.js';
import { createDocumentService } from '../services/documentService.js';

describe('documentMapper — mapBackendDocumentToUi', () => {
  it('maps a PDF DTO accurately without mutating the source or exposing internal fields', () => {
    const dto = {
      id: 'doc-123',
      originalName: 'Computer Science Notes.pdf',
      mimeType: 'application/pdf',
      fileExtension: '.pdf',
      fileSizeBytes: 3_565_158,
      processingStatus: 'COMPLETED',
      createdAt: '2026-11-22T10:30:00.000Z',
      updatedAt: '2026-11-22T10:31:00.000Z',
      // Simulate unexpected sensitive fields that must never be copied
      storageKey: 'users/u1/documents/doc-123/file.pdf',
      storageBucket: 'documind-documents',
      checksumSha256: 'deadbeef',
      userId: 'user-1',
      extractedText: 'Secret document text',
    };
    const snapshot = { ...dto };

    const mapped = mapBackendDocumentToUi(dto);

    assert.deepEqual(dto, snapshot);
    assert.equal(mapped.id, 'doc-123');
    assert.equal(mapped.name, 'Computer Science Notes');
    assert.equal(mapped.fileName, 'Computer Science Notes.pdf');
    assert.equal(mapped.type, 'PDF');
    assert.equal(mapped.sizeBytes, 3_565_158);
    assert.equal(mapped.size, '3.4 MB');
    assert.equal(mapped.createdAt, '2026-11-22T10:30:00.000Z');
    assert.equal(mapped.timestamp, Date.parse('2026-11-22T10:30:00.000Z'));
    assert.equal(typeof mapped.dateAdded, 'string');
    assert.ok(mapped.dateAdded.length > 0);
    assert.equal(mapped.processingStatus, 'COMPLETED');
    assert.equal(mapped.status, 'Processed');

    for (const forbidden of [
      'storageKey',
      'storageBucket',
      'checksumSha256',
      'userId',
      'extractedText',
    ]) {
      assert.equal(forbidden in mapped, false);
    }
  });

  it('maps a DOCX DTO using extension or MIME type', () => {
    const mapped = mapBackendDocumentToUi({
      id: 'doc-456',
      originalName: 'Database.Management.DOCX',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileExtension: '.docx',
      fileSizeBytes: 2048,
      processingStatus: 'PENDING',
      createdAt: '2026-11-21T08:00:00.000Z',
    });

    assert.equal(mapped.name, 'Database.Management');
    assert.equal(mapped.fileName, 'Database.Management.DOCX');
    assert.equal(mapped.type, 'DOCX');
    assert.equal(mapped.sizeBytes, 2048);
    assert.equal(mapped.size, '2 KB');
    assert.equal(mapped.status, 'Processing');
  });

  it('maps every processingStatus enum value accurately', () => {
    const cases = [
      ['PENDING', 'Processing'],
      ['PROCESSING', 'Processing'],
      ['COMPLETED', 'Processed'],
      ['FAILED', 'Failed'],
    ];

    for (const [processingStatus, expectedStatus] of cases) {
      const mapped = mapBackendDocumentToUi({
        id: 'doc-1',
        originalName: 'file.pdf',
        fileExtension: '.pdf',
        fileSizeBytes: 100,
        processingStatus,
        createdAt: '2026-11-21T08:00:00.000Z',
      });
      assert.equal(mapped.processingStatus, processingStatus);
      assert.equal(mapped.status, expectedStatus);
    }
  });

  it('handles invalid dates and missing optional values defensively', () => {
    const mapped = mapBackendDocumentToUi({
      id: 'doc-bad-date',
      originalName: 'notes.pdf',
      createdAt: 'not-a-date',
    });

    assert.equal(mapped.createdAt, null);
    assert.equal(mapped.timestamp, null);
    assert.equal(mapped.dateAdded, '');
    assert.equal(mapped.sizeBytes, null);
    assert.equal(mapped.size, '');
    assert.equal(mapped.type, 'UNKNOWN');
    assert.equal(mapped.processingStatus, null);
    assert.equal(mapped.status, 'Unknown');
  });
});

describe('documentService — API integration contract', () => {
  it('listDocuments calls GET /documents with params/signal and preserves pagination & statistics', async () => {
    const calls = [];
    const controller = new AbortController();
    const mockApi = {
      get: async (url, config) => {
        calls.push({ url, config });
        return {
          data: {
            status: 'success',
            data: {
              documents: [
                {
                  id: 'd1',
                  originalName: 'Notes.pdf',
                  mimeType: 'application/pdf',
                  fileExtension: '.pdf',
                  fileSizeBytes: 1024,
                  processingStatus: 'COMPLETED',
                  createdAt: '2026-11-22T00:00:00.000Z',
                },
              ],
              pagination: { page: 2, limit: 10, totalCount: 15, totalPages: 2, hasNextPage: false, hasPreviousPage: true },
              statistics: { total: 15, processed: 12, processing: 2, failed: 1 },
            },
          },
        };
      },
    };

    const svc = createDocumentService(mockApi);
    const res = await svc.listDocuments({ page: 2, type: 'PDF' }, { signal: controller.signal });

    assert.equal(calls[0].url, '/documents');
    assert.deepEqual(calls[0].config.params, { page: 2, type: 'PDF' });
    assert.equal(calls[0].config.signal, controller.signal);
    assert.equal(res.documents.length, 1);
    assert.equal(res.documents[0].status, 'Processed');
    assert.equal(res.pagination.totalCount, 15);
    assert.equal(res.statistics.total, 15);
  });

  it('uploadDocument sends FormData field "file", 60s timeout, progress/signal, and clears JSON Content-Type', async () => {
    const calls = [];
    const controller = new AbortController();
    const onUploadProgress = () => {};
    const mockFile = new Blob(['%PDF-1.4'], { type: 'application/pdf' });

    const mockApi = {
      post: async (url, body, config) => {
        calls.push({ url, body, config });
        return {
          data: {
            status: 'success',
            data: {
              document: {
                id: 'd2',
                originalName: 'upload.pdf',
                mimeType: 'application/pdf',
                fileExtension: '.pdf',
                fileSizeBytes: 8,
                processingStatus: 'PENDING',
                createdAt: '2026-11-22T00:00:00.000Z',
              },
            },
          },
        };
      },
    };

    const svc = createDocumentService(mockApi);
    const doc = await svc.uploadDocument(mockFile, {
      onUploadProgress,
      signal: controller.signal,
    });

    assert.equal(calls[0].url, '/documents');
    assert.ok(calls[0].body instanceof FormData);
    assert.equal(calls[0].body.get('file') instanceof Blob, true);
    assert.equal(calls[0].config.timeout, 60000);
    assert.equal(calls[0].config.headers['Content-Type'], undefined);
    assert.equal(calls[0].config.onUploadProgress, onUploadProgress);
    assert.equal(calls[0].config.signal, controller.signal);
    assert.equal(doc.id, 'd2');
    assert.equal(doc.status, 'Processing');
  });

  it('getDocument, getDocumentDownloadUrl, and deleteDocument call the expected endpoints and unwrap data', async () => {
    const calls = [];
    const controller = new AbortController();
    const mockApi = {
      get: async (url, config) => {
        calls.push({ method: 'GET', url, config });
        if (url.endsWith('/download')) {
          return {
            data: {
              status: 'success',
              data: { download: { url: 'https://signed.example.com/file', expiresIn: 60 } },
            },
          };
        }
        return {
          data: {
            status: 'success',
            data: {
              document: {
                id: 'd3',
                originalName: 'Guide.docx',
                fileExtension: '.docx',
                fileSizeBytes: 512,
                processingStatus: 'FAILED',
                createdAt: '2026-11-22T00:00:00.000Z',
              },
            },
          },
        };
      },
      delete: async (url) => {
        calls.push({ method: 'DELETE', url });
        return {
          data: {
            status: 'success',
            data: { documentId: 'd3', deleted: true },
          },
        };
      },
    };

    const svc = createDocumentService(mockApi);

    const doc = await svc.getDocument('d3', { signal: controller.signal });
    assert.equal(calls[0].url, '/documents/d3');
    assert.equal(calls[0].config.signal, controller.signal);
    assert.equal(doc.type, 'DOCX');
    assert.equal(doc.status, 'Failed');

    const dl = await svc.getDocumentDownloadUrl('d3');
    assert.equal(calls[1].url, '/documents/d3/download');
    assert.deepEqual(dl, { url: 'https://signed.example.com/file', expiresIn: 60 });

    const del = await svc.deleteDocument('d3');
    assert.equal(calls[2].method, 'DELETE');
    assert.equal(calls[2].url, '/documents/d3');
    assert.deepEqual(del, { documentId: 'd3', deleted: true });
  });

  it('rejects a list response with missing documents, pagination, or statistics', async () => {
    const cases = [
      {
        data: {
          pagination: { page: 1, limit: 10, totalCount: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
          statistics: { total: 0, processed: 0, processing: 0, failed: 0 },
        },
        message: 'Invalid document list response',
      },
      {
        data: {
          documents: [],
          statistics: { total: 0, processed: 0, processing: 0, failed: 0 },
        },
        message: 'Invalid document list pagination',
      },
      {
        data: {
          documents: [],
          pagination: { page: 1, limit: 10, totalCount: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
        },
        message: 'Invalid document list statistics',
      },
    ];

    for (const testCase of cases) {
      const svc = createDocumentService({
        get: async () => ({ data: { data: testCase.data } }),
      });
      await assert.rejects(
        () => svc.listDocuments(),
        (error) => error.message === testCase.message
      );
    }
  });

  it('rejects missing upload and retrieved document DTOs', async () => {
    const postService = createDocumentService({
      post: async () => ({ data: { data: {} } }),
    });
    await assert.rejects(
      () => postService.uploadDocument(new Blob(['data'])),
      /Invalid upload document response/
    );

    const getService = createDocumentService({
      get: async () => ({ data: { data: {} } }),
    });
    await assert.rejects(
      () => getService.getDocument('d4'),
      /Invalid retrieved document response/
    );
  });

  it('rejects invalid download URLs and expiry values', async () => {
    const invalidUrls = ['', 'not-a-url', 'file:///tmp/document.pdf'];
    for (const url of invalidUrls) {
      const svc = createDocumentService({
        get: async () => ({
          data: { data: { download: { url, expiresIn: 60 } } },
        }),
      });
      await assert.rejects(
        () => svc.getDocumentDownloadUrl('d5'),
        /Invalid document download response/
      );
    }

    for (const expiresIn of [0, -1, '60', null]) {
      const svc = createDocumentService({
        get: async () => ({
          data: {
            data: {
              download: {
                url: 'https://signed.example.com/file',
                expiresIn,
              },
            },
          },
        }),
      });
      await assert.rejects(
        () => svc.getDocumentDownloadUrl('d5'),
        /Invalid document download response/
      );
    }
  });

  it('rejects delete responses with missing or non-boolean deleted values', async () => {
    for (const responseData of [
      { documentId: 'd6' },
      { documentId: 'd6', deleted: 'true' },
      { documentId: '', deleted: true },
      { deleted: true },
    ]) {
      const svc = createDocumentService({
        delete: async () => ({ data: { data: responseData } }),
      });
      await assert.rejects(
        () => svc.deleteDocument('d6'),
        /Invalid document delete response/
      );
    }
  });
});
