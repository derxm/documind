import { Worker } from 'node:worker_threads';
import { DocumentExtractionError } from './documentExtraction.utils.js';

const EXTRACTION_ERROR_CODES = new Set([
  'DOCUMENT_CORRUPT',
  'DOCUMENT_ENCRYPTED',
  'DOCUMENT_EMPTY',
  'DOCUMENT_PAGE_LIMIT_EXCEEDED',
  'EXTRACTED_TEXT_LIMIT_EXCEEDED',
  'DOCUMENT_EXTRACTION_FAILED',
  'DOCUMENT_INPUT_LIMIT_EXCEEDED',
]);

function createProcessingTimeoutError() {
  const error = new Error('Document processing exceeded the time limit');
  error.code = 'DOCUMENT_PROCESSING_TIMEOUT';
  return error;
}

/**
 * Runs the existing extractor in a terminable thread so a parser cannot hold
 * the processing worker past its per-document deadline.
 *
 * @param {'pdf' | 'docx'} format
 * @param {Buffer} buffer
 * @param {number} timeoutMs
 * @returns {Promise<{ text: string, pageCount: number | null }>}
 */
export function runDocumentExtraction(format, buffer, timeoutMs) {
  if (!Buffer.isBuffer(buffer)) {
    return Promise.reject(new TypeError('Extraction input must be a Buffer'));
  }
  if (format !== 'pdf' && format !== 'docx') {
    return Promise.reject(new TypeError('Unsupported extraction format'));
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(createProcessingTimeoutError());
  }

  const transferableBuffer = Uint8Array.from(buffer);
  const worker = new Worker(new URL('../workers/documentExtraction.thread.js', import.meta.url), {
    workerData: { format, buffer: transferableBuffer },
    transferList: [transferableBuffer.buffer],
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let timeoutError;
    let timer;

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };

    worker.once('message', (message) => {
      if (message?.ok === true && message.result) {
        finish(resolve, message.result);
        return;
      }

      const code = EXTRACTION_ERROR_CODES.has(message?.code)
        ? message.code
        : 'DOCUMENT_EXTRACTION_FAILED';
      finish(reject, new DocumentExtractionError(code));
    });

    worker.once('error', () => {
      finish(
        reject,
        timedOut ? timeoutError : new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED')
      );
    });

    worker.once('exit', (exitCode) => {
      if (!settled) {
        finish(
          reject,
          timedOut || exitCode !== 0
            ? timeoutError || new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED')
            : new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED')
        );
      }
    });

    timer = setTimeout(() => {
      timedOut = true;
      timeoutError = createProcessingTimeoutError();
      worker.terminate().then(
        () => finish(reject, timeoutError),
        () => {
          console.error('[Document Worker] Extraction thread termination failed', {
            code: 'EXTRACTION_THREAD_TERMINATION_FAILED',
          });
          finish(reject, timeoutError);
        }
      );
    }, timeoutMs);
  });
}
