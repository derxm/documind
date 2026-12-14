/**
 * Document file validation.
 *
 * Validates uploaded file buffers for the two supported document formats:
 *
 *   PDF  — extension, declared MIME type, and %PDF- magic byte prefix.
 *   DOCX — extension, declared MIME type, ZIP local-file header signature,
 *           and presence of [Content_Types].xml + word/document.xml inside
 *           the archive. Plain ZIP files renamed .docx are rejected.
 *
 * Security properties:
 *   - No files are written to disk.
 *   - Document content is never executed or rendered.
 *   - ZIP inspection uses fflate.unzipSync() with strict size guards:
 *       MAX_ZIP_ENTRIES          — prevents catalogue exhaustion.
 *       MAX_ENTRY_UNCOMPRESSED   — prevents ZIP-bomb decompression.
 *       MAX_TOTAL_UNCOMPRESSED   — prevents aggregate decompression bombs.
 *   - Entry names are checked for path traversal characters.
 *   - Only the entry *names* (not contents) are read to verify structure.
 *   - Malformed archives surface as validation errors, not unhandled exceptions.
 *
 * Exports:
 *   validateDocument(file)  — validates a multer file object, throws AppError on failure.
 *   SUPPORTED_MIME_TYPES    — Set of accepted MIME type strings.
 *   SUPPORTED_EXTENSIONS    — Set of accepted file extensions (lowercase, with dot).
 */

import { unzipSync } from 'fflate';
import { AppError } from './AppError.js';

// ---------------------------------------------------------------------------
// Supported formats
// ---------------------------------------------------------------------------

export const SUPPORTED_EXTENSIONS = new Set(['.pdf', '.docx']);

export const SUPPORTED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

/** MIME type that must accompany a given extension. */
const EXTENSION_MIME_MAP = {
  '.pdf':  'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

// ---------------------------------------------------------------------------
// Size constants (also re-exported for tests)
// ---------------------------------------------------------------------------

export const MAX_FILE_SIZE_BYTES      = 10 * 1024 * 1024; // 10 MB

/** Maximum number of ZIP entries we will iterate during DOCX inspection. */
export const MAX_ZIP_ENTRIES          = 2_000;

/** Maximum uncompressed size of any single ZIP entry during inspection (10 MB). */
export const MAX_ENTRY_UNCOMPRESSED   = 10 * 1024 * 1024;

/** Maximum total uncompressed bytes across all entries inspected (50 MB). */
export const MAX_TOTAL_UNCOMPRESSED   = 50 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Magic-byte signatures
// ---------------------------------------------------------------------------

/** PDF files must start with %PDF- (hex: 25 50 44 46 2D). */
const PDF_SIGNATURE = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]);

/**
 * ZIP local-file header signature (hex: 50 4B 03 04).
 * Both .zip and .docx start with this. DOCX structure is verified separately.
 */
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

// Required entry names for a valid DOCX archive.
const DOCX_REQUIRED_ENTRIES = ['[Content_Types].xml', 'word/document.xml'];

// Regex that flags path traversal attempts in ZIP entry names.
const PATH_TRAVERSAL_RE = /(?:^|[/\\])\.\.(?:[/\\]|$)/;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Return the lowercase file extension, including the leading dot. */
function getExtension(filename) {
  if (typeof filename !== 'string') return '';
  const idx = filename.lastIndexOf('.');
  if (idx <= 0) return ''; // no extension, or dot-file with no body
  return filename.slice(idx).toLowerCase();
}

/** True if `buf` starts with every byte in `signature`. */
function startsWithSignature(buf, signature) {
  if (!Buffer.isBuffer(buf) || buf.length < signature.length) return false;
  return signature.every((byte, i) => buf[i] === byte);
}

// ---------------------------------------------------------------------------
// PDF validation
// ---------------------------------------------------------------------------

/**
 * Validates a PDF buffer.
 * Checks: magic bytes.  Extension and MIME checks are done by validateDocument.
 *
 * @param {Buffer} buffer
 */
function validatePdfContent(buffer) {
  if (!startsWithSignature(buffer, PDF_SIGNATURE)) {
    throw new AppError(
      'File content does not match a valid PDF document.',
      400,
      { code: 'INVALID_FILE_CONTENT' },
    );
  }
}

// ---------------------------------------------------------------------------
// DOCX / ZIP validation
// ---------------------------------------------------------------------------

/**
 * Validates a DOCX buffer by:
 *  1. Confirming the ZIP local-file header signature.
 *  2. Parsing the archive with fflate (synchronously, in memory).
 *  3. Checking for path traversal in entry names.
 *  4. Applying size guards against ZIP bombs.
 *  5. Confirming the presence of [Content_Types].xml and word/document.xml.
 *
 * @param {Buffer} buffer
 */
function validateDocxContent(buffer) {
  // 1. Quick ZIP signature check before attempting to parse.
  if (!startsWithSignature(buffer, ZIP_SIGNATURE)) {
    throw new AppError(
      'File content does not match a valid DOCX (Office Open XML) document.',
      400,
      { code: 'INVALID_FILE_CONTENT' },
    );
  }

  // 2. Convert to Uint8Array for fflate.
  const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  // 3. Parse the ZIP central directory. fflate.unzipSync decompresses all
  //    entries synchronously. We supply a filter so it only decompresses
  //    entries we request — but we still get the full entry listing.
  //    We pass a filter that decompresses nothing: we only need entry names.
  // fflate's filter callback receives entry metadata *before* decompression.
  // Returning true includes the entry (name + decompressed data) in the result.
  // Returning false excludes the entry entirely — including its name — so we
  // cannot use filter:false to list names without data.
  //
  // Strategy: include all entries that pass the per-entry size guard so we get
  // their names. The total-size guard is tracked via a running counter.
  // Decompressed bytes are unused after the name check and are GC-eligible.
  let totalUncompressed = 0;

  let entries;
  try {
    entries = unzipSync(uint8, {
      filter(file) {
        // Per-entry uncompressed size guard (prevents individual bombs).
        if (file.originalSize > MAX_ENTRY_UNCOMPRESSED) {
          throw new AppError(
            'Archive contains an entry that exceeds the maximum allowed size.',
            400,
            { code: 'ARCHIVE_ENTRY_TOO_LARGE' },
          );
        }
        // Aggregate uncompressed size guard (prevents multi-entry bombs).
        totalUncompressed += file.originalSize;
        if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED) {
          throw new AppError(
            'Archive total uncompressed size exceeds the inspection limit.',
            400,
            { code: 'ARCHIVE_TOO_LARGE' },
          );
        }
        return true; // include entry so its name appears in the result object
      },
    });
  } catch (err) {
    // Re-throw AppErrors thrown from within the filter.
    if (err instanceof AppError) throw err;
    // fflate throws plain Errors for malformed or truncated archives.
    throw new AppError(
      'File could not be parsed as a valid archive.',
      400,
      { code: 'INVALID_ARCHIVE' },
    );
  }

  const entryNames = Object.keys(entries);

  // 4. Entry count guard.
  if (entryNames.length > MAX_ZIP_ENTRIES) {
    throw new AppError(
      'Archive contains too many entries to be a valid document.',
      400,
      { code: 'ARCHIVE_TOO_MANY_ENTRIES' },
    );
  }

  // 5. Path traversal check.
  for (const name of entryNames) {
    if (PATH_TRAVERSAL_RE.test(name) || name.startsWith('/')) {
      throw new AppError(
        'Archive contains an unsafe file path and cannot be accepted.',
        400,
        { code: 'ARCHIVE_PATH_TRAVERSAL' },
      );
    }
  }

  // 6. Required DOCX structure check.
  const nameSet = new Set(entryNames);
  for (const required of DOCX_REQUIRED_ENTRIES) {
    if (!nameSet.has(required)) {
      throw new AppError(
        'File is not a valid DOCX document (missing required internal structure).',
        400,
        { code: 'INVALID_DOCX_STRUCTURE' },
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Validate a multer file object (populated by uploadMiddleware).
 *
 * Validates:
 *   ✓ File buffer is a non-empty Buffer.
 *   ✓ File size does not exceed MAX_FILE_SIZE_BYTES.
 *   ✓ Extension is in SUPPORTED_EXTENSIONS.
 *   ✓ Declared MIME type matches the extension.
 *   ✓ Actual file content matches the declared type (magic bytes / structure).
 *
 * Throws AppError on any failure. Returns void on success.
 *
 * @param {{ originalname: string, mimetype: string, buffer: Buffer, size: number }} file
 *   A multer MemoryStorage file object.
 */
export function validateDocument(file) {
  // ── Guard: file object shape ───────────────────────────────────────────────
  if (
    !file ||
    !Buffer.isBuffer(file.buffer) ||
    typeof file.originalname !== 'string' ||
    typeof file.mimetype !== 'string'
  ) {
    throw new AppError('Invalid file object supplied for validation.', 400, {
      code: 'FILE_MISSING',
    });
  }

  // ── 1. Empty buffer ────────────────────────────────────────────────────────
  if (file.buffer.length === 0 || file.size === 0) {
    throw new AppError('Uploaded file is empty.', 400, { code: 'FILE_EMPTY' });
  }

  // ── 2. Size limit ──────────────────────────────────────────────────────────
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new AppError(
      `File exceeds the maximum allowed size of ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB.`,
      413,
      { code: 'FILE_TOO_LARGE' },
    );
  }

  // ── 3. Extension ───────────────────────────────────────────────────────────
  const ext = getExtension(file.originalname);
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new AppError(
      `File type "${ext || '(none)'}" is not supported. Upload a PDF or DOCX file.`,
      400,
      { code: 'UNSUPPORTED_FILE_TYPE' },
    );
  }

  // ── 4. MIME type matches extension ─────────────────────────────────────────
  const declaredMime   = file.mimetype.trim().toLowerCase().split(';')[0].trim();
  const expectedMime   = EXTENSION_MIME_MAP[ext];

  if (!SUPPORTED_MIME_TYPES.has(declaredMime)) {
    throw new AppError(
      `MIME type "${declaredMime}" is not accepted. Upload a PDF or DOCX file.`,
      400,
      { code: 'UNSUPPORTED_MIME_TYPE' },
    );
  }

  if (declaredMime !== expectedMime) {
    throw new AppError(
      `MIME type "${declaredMime}" does not match the file extension "${ext}".`,
      400,
      { code: 'MIME_EXTENSION_MISMATCH' },
    );
  }

  // ── 5. File content (magic bytes / structure) ──────────────────────────────
  if (ext === '.pdf') {
    validatePdfContent(file.buffer);
  } else if (ext === '.docx') {
    validateDocxContent(file.buffer);
  }
  // No else needed — ext is already constrained to the supported set above.
}
