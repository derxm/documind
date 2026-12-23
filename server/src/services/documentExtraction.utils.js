export const MAX_EXTRACTED_TEXT_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_PAGES = 500;
export const PDF_PAGE_SEPARATOR = '\n\f\n';

const ERROR_MESSAGES = Object.freeze({
  DOCUMENT_CORRUPT: 'Document is malformed or corrupt',
  DOCUMENT_ENCRYPTED: 'Encrypted documents are not supported',
  DOCUMENT_EMPTY: 'Document contains no extractable text',
  DOCUMENT_PAGE_LIMIT_EXCEEDED: 'Document exceeds the maximum page count',
  EXTRACTED_TEXT_LIMIT_EXCEEDED: 'Extracted text exceeds the maximum size',
  DOCUMENT_EXTRACTION_FAILED: 'Document text extraction failed',
  DOCUMENT_INPUT_LIMIT_EXCEEDED: 'Document exceeds the maximum input size',
});

export class DocumentExtractionError extends Error {
  constructor(code) {
    const message = ERROR_MESSAGES[code];
    if (!message) {
      throw new TypeError('Unknown document extraction error code');
    }

    super(message);
    this.name = 'DocumentExtractionError';
    this.code = code;
    this.retryable = false;

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}

export function normalizeExtractedText(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n\f]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n*\f\n*/g, '\n\f\n')
    .trim();
}

export function assertExtractedTextWithinLimit(text) {
  if (Buffer.byteLength(text, 'utf8') > MAX_EXTRACTED_TEXT_BYTES) {
    throw new DocumentExtractionError('EXTRACTED_TEXT_LIMIT_EXCEEDED');
  }
}
