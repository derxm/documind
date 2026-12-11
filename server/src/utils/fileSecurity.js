const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_FILENAME_LENGTH = 80;
const SAFE_EXTENSION_REGEX = /^\.[a-z0-9]{1,10}$/;

function assertValidUuid(value, fieldName) {
  if (typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
    throw new TypeError(`${fieldName} must be a valid UUID`);
  }
  return value.trim();
}

/**
 * Sanitize an original user-supplied filename for safe storage-key composition.
 * Strips directory traversal, path separators, control characters, and unsafe symbols,
 * preserves a safe extension, and caps length at 80 characters.
 *
 * @param {string} originalName
 * @returns {string}
 */
export function sanitizeOriginalFilename(originalName) {
  if (typeof originalName !== 'string') {
    return 'document';
  }

  // Remove control characters and null bytes first
  const withoutControl = originalName.replace(/[\x00-\x1f\x7f]/g, '');

  // Extract final path segment across both POSIX and Windows separators
  const segments = withoutControl.split(/[/\\]+/).filter(Boolean);
  const rawBase = segments.length > 0 ? segments[segments.length - 1] : '';

  // Remove traversal dots
  const noTraversal = rawBase.replace(/\.\.+/g, '.');

  const lastDot = noTraversal.lastIndexOf('.');
  let rawStem = noTraversal;
  let extension = '';

  if (lastDot > 0) {
    const candidateExt = noTraversal.slice(lastDot).toLowerCase();
    if (SAFE_EXTENSION_REGEX.test(candidateExt)) {
      extension = candidateExt;
      rawStem = noTraversal.slice(0, lastDot);
    }
  }

  const sanitizedStem = rawStem
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '');

  const maxStemLength = Math.max(1, MAX_FILENAME_LENGTH - extension.length);
  const finalStem = (sanitizedStem || 'document').slice(0, maxStemLength).replace(/[._-]+$/g, '') || 'document';

  return `${finalStem}${extension}`;
}

/**
 * Generate a collision-free, tenant-scoped Supabase Storage key:
 * users/{userId}/documents/{documentId}/{timestamp}-{sanitizedFilename}
 *
 * @param {Object} params
 * @param {string} params.userId
 * @param {string} params.documentId
 * @param {string} params.originalName
 * @returns {string}
 */
export function generateDocumentStorageKey({ userId, documentId, originalName }) {
  const safeUserId = assertValidUuid(userId, 'userId');
  const safeDocumentId = assertValidUuid(documentId, 'documentId');
  const timestamp = Date.now();
  const sanitizedFilename = sanitizeOriginalFilename(originalName);

  return `users/${safeUserId}/documents/${safeDocumentId}/${timestamp}-${sanitizedFilename}`;
}
