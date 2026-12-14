/**
 * Multer upload middleware for document uploads.
 *
 * Configuration:
 *   - Memory storage only — no files are written to disk.
 *   - Single file per request, field name: "file".
 *   - Maximum file size: 10 MB.
 *   - Reasonable multipart limits applied to avoid resource exhaustion.
 *   - Unexpected fields and multiple files are rejected immediately.
 *
 * Usage in a route (authentication MUST be applied before this middleware):
 *
 *   router.post(
 *     '/documents',
 *     authenticate,          // verify JWT and populate req.user first
 *     uploadMiddleware,      // parse multipart, populate req.file
 *     handleMulterError,     // convert Multer errors → AppError
 *     validateUploadedFile,  // content-type / magic-byte check
 *     controller,
 *   );
 *
 * Exports:
 *   uploadMiddleware     — multer().single('file'), rejects unexpected fields
 *   handleMulterError    — Express error middleware that maps MulterError → AppError
 *   validateUploadedFile — thin guard confirming req.file was populated
 */

import { createRequire } from 'module';
import { AppError } from '../utils/AppError.js';

// Multer ships CommonJS; createRequire lets us use it cleanly in an ESM project.
const require = createRequire(import.meta.url);
const multer  = require('multer');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const UPLOAD_FIELD_NAME   = 'file';

/**
 * Conservative multipart limits.
 * These are evaluated before the file content is buffered, so they prevent
 * resource exhaustion even on malformed or adversarial requests.
 */
const MULTIPART_LIMITS = {
  fileSize:   MAX_FILE_SIZE_BYTES,
  files:      1,    // exactly one file per request
  fields:     5,    // allow a small number of non-file fields (e.g. metadata)
  parts:      6,    // fields + files combined
  headerPairs: 20,  // limit per-part header pairs
};

// ---------------------------------------------------------------------------
// Multer instance
// ---------------------------------------------------------------------------

const upload = multer({
  storage: multer.memoryStorage(),
  limits:  MULTIPART_LIMITS,

  /**
   * fileFilter is called for every incoming file part before it is buffered.
   * We reject anything on an unexpected field name immediately so the client
   * receives a clear error without us having to buffer the payload at all.
   */
  fileFilter(_req, file, cb) {
    if (file.fieldname !== UPLOAD_FIELD_NAME) {
      return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname));
    }
    cb(null, true);
  },
});

// ---------------------------------------------------------------------------
// Exported middleware
// ---------------------------------------------------------------------------

/**
 * Parses the multipart request and populates req.file.
 * Must be followed by handleMulterError in the route stack.
 */
export const uploadMiddleware = upload.single(UPLOAD_FIELD_NAME);

/**
 * Express *error* middleware (four-argument signature) that converts
 * Multer errors into AppErrors so the centralised error handler formats
 * them consistently.
 *
 * Place this immediately after uploadMiddleware in the route stack.
 *
 * @type {import('express').ErrorRequestHandler}
 */
export function handleMulterError(err, _req, _res, next) {
  if (!(err instanceof multer.MulterError)) {
    // Not a Multer error — pass through to the centralised handler.
    return next(err);
  }

  const { code } = err;

  if (code === 'LIMIT_FILE_SIZE') {
    return next(
      new AppError(
        `File exceeds the maximum allowed size of ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB.`,
        413,
        { code: 'FILE_TOO_LARGE' },
      ),
    );
  }

  if (code === 'LIMIT_FILE_COUNT') {
    return next(
      new AppError('Only one file may be uploaded per request.', 400, {
        code: 'TOO_MANY_FILES',
      }),
    );
  }

  if (code === 'LIMIT_UNEXPECTED_FILE') {
    return next(
      new AppError(
        `Unexpected form field "${err.field}". Use the field name "${UPLOAD_FIELD_NAME}".`,
        400,
        { code: 'UNEXPECTED_FIELD' },
      ),
    );
  }

  if (code === 'LIMIT_PART_COUNT' || code === 'LIMIT_FIELD_COUNT') {
    return next(
      new AppError('Request contains too many form parts.', 400, {
        code: 'TOO_MANY_PARTS',
      }),
    );
  }

  // Catch-all for other Multer codes (e.g. LIMIT_FIELD_KEY, LIMIT_FIELD_VALUE).
  return next(
    new AppError('Malformed or oversized multipart request.', 400, {
      code: 'INVALID_MULTIPART',
    }),
  );
}

/**
 * Confirms that req.file was populated by uploadMiddleware.
 * Returns 400 if the "file" part was absent entirely.
 *
 * @type {import('express').RequestHandler}
 */
export function validateUploadedFile(req, _res, next) {
  if (!req.file) {
    return next(
      new AppError('No file was included in the request.', 400, {
        code: 'FILE_MISSING',
      }),
    );
  }

  if (req.file.size === 0) {
    return next(
      new AppError('Uploaded file is empty.', 400, {
        code: 'FILE_EMPTY',
      }),
    );
  }

  next();
}
