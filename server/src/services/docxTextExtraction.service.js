import mammoth from 'mammoth';
import {
  assertExtractedTextWithinLimit,
  DocumentExtractionError,
  normalizeExtractedText,
} from './documentExtraction.utils.js';
import { validateDocument } from '../utils/documentValidation.js';

const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function validateDocxBuffer(buffer) {
  try {
    validateDocument({
      originalname: 'document.docx',
      mimetype: DOCX_MIME_TYPE,
      buffer,
      size: buffer.length,
    });
  } catch (error) {
    if (error?.code === 'FILE_TOO_LARGE') {
      throw new DocumentExtractionError('DOCUMENT_INPUT_LIMIT_EXCEEDED');
    }
    if (error?.isOperational) {
      throw new DocumentExtractionError('DOCUMENT_CORRUPT');
    }
    throw new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED');
  }
}

/**
 * Extract normalized raw text from a DOCX Buffer.
 *
 * @param {Buffer} buffer
 * @returns {Promise<{ text: string, pageCount: null }>}
 */
export async function extractDocxText(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('DOCX input must be a Buffer');
  }

  validateDocxBuffer(buffer);

  let result;
  try {
    result = await mammoth.extractRawText({ buffer });
  } catch {
    throw new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED');
  }

  if (typeof result?.value !== 'string') {
    throw new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED');
  }

  const text = normalizeExtractedText(result.value);
  assertExtractedTextWithinLimit(text);
  if (!text) {
    throw new DocumentExtractionError('DOCUMENT_EMPTY');
  }

  return { text, pageCount: null };
}
