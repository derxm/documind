import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  assertExtractedTextWithinLimit,
  DocumentExtractionError,
  MAX_EXTRACTED_TEXT_BYTES,
  MAX_PDF_PAGES,
  normalizeExtractedText,
  PDF_PAGE_SEPARATOR,
} from './documentExtraction.utils.js';

const CORRUPT_PDF_ERROR_NAMES = new Set([
  'InvalidPDFException',
  'MissingPDFException',
  'FormatError',
]);

function mapPdfError(error) {
  if (error?.name === 'PasswordException') {
    return new DocumentExtractionError('DOCUMENT_ENCRYPTED');
  }
  if (CORRUPT_PDF_ERROR_NAMES.has(error?.name)) {
    return new DocumentExtractionError('DOCUMENT_CORRUPT');
  }
  return new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED');
}

function extractPageText(items) {
  const parts = [];

  for (const item of items) {
    if (typeof item.str !== 'string' || item.str.length === 0) continue;
    parts.push(item.str, item.hasEOL ? '\n' : ' ');
  }

  return normalizeExtractedText(parts.join(''));
}

/**
 * Extract normalized text from a PDF Buffer while retaining page boundaries.
 *
 * @param {Buffer} buffer
 * @returns {Promise<{ text: string, pageCount: number }>}
 */
export async function extractPdfText(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('PDF input must be a Buffer');
  }

  let loadingTask;
  let extractionFailed = false;

  try {
    loadingTask = getDocument({
      data: new Uint8Array(buffer),
      verbosity: 0,
    });

    const pdfDocument = await loadingTask.promise;
    const pageCount = pdfDocument.numPages;
    if (pageCount > MAX_PDF_PAGES) {
      throw new DocumentExtractionError('DOCUMENT_PAGE_LIMIT_EXCEEDED');
    }

    const pages = [];
    let textBytes = 0;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);
      let pageText;

      try {
        const content = await page.getTextContent();
        pageText = extractPageText(content.items);
      } finally {
        page.cleanup();
      }

      const separator = pages.length > 0 ? PDF_PAGE_SEPARATOR : '';
      textBytes += Buffer.byteLength(separator, 'utf8');
      textBytes += Buffer.byteLength(pageText, 'utf8');
      if (textBytes > MAX_EXTRACTED_TEXT_BYTES) {
        throw new DocumentExtractionError('EXTRACTED_TEXT_LIMIT_EXCEEDED');
      }
      pages.push(pageText);
    }

    const text = normalizeExtractedText(pages.join(PDF_PAGE_SEPARATOR));
    assertExtractedTextWithinLimit(text);
    if (!text) {
      throw new DocumentExtractionError('DOCUMENT_EMPTY');
    }

    return { text, pageCount };
  } catch (error) {
    extractionFailed = true;
    if (error instanceof DocumentExtractionError) {
      throw error;
    }
    throw mapPdfError(error);
  } finally {
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {
        if (!extractionFailed) {
          throw new DocumentExtractionError('DOCUMENT_EXTRACTION_FAILED');
        }
      }
    }
  }
}
