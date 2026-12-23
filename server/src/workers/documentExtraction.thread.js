import { parentPort, workerData } from 'node:worker_threads';
import { DocumentExtractionError } from '../services/documentExtraction.utils.js';

const EXTRACTION_ERROR_CODES = new Set([
  'DOCUMENT_CORRUPT',
  'DOCUMENT_ENCRYPTED',
  'DOCUMENT_EMPTY',
  'DOCUMENT_PAGE_LIMIT_EXCEEDED',
  'EXTRACTED_TEXT_LIMIT_EXCEEDED',
  'DOCUMENT_EXTRACTION_FAILED',
  'DOCUMENT_INPUT_LIMIT_EXCEEDED',
]);

if (!parentPort) {
  throw new Error('Document extraction thread requires a parent worker');
}

try {
  const buffer = Buffer.from(workerData.buffer);
  const extractModule =
    workerData.format === 'pdf'
      ? await import('../services/pdfTextExtraction.service.js')
      : workerData.format === 'docx'
        ? await import('../services/docxTextExtraction.service.js')
        : null;
  const extract =
    workerData.format === 'pdf'
      ? extractModule?.extractPdfText
      : extractModule?.extractDocxText;

  if (!extract) {
    throw new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED');
  }

  const result = await extract(buffer);
  parentPort.postMessage({ ok: true, result });
} catch (error) {
  const code =
    error instanceof DocumentExtractionError && EXTRACTION_ERROR_CODES.has(error.code)
      ? error.code
      : 'DOCUMENT_EXTRACTION_FAILED';
  parentPort.postMessage({ ok: false, code });
} finally {
  parentPort.close();
}
