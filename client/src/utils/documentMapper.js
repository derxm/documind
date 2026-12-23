const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const STATUS_MAP = Object.freeze({
  PENDING: 'Processing',
  PROCESSING: 'Processing',
  COMPLETED: 'Processed',
  FAILED: 'Failed',
});

/**
 * Format a numeric byte count using the project's human-readable size conventions.
 *
 * @param {number | null} bytes
 * @returns {string}
 */
export function formatDocumentSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '';
  }
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

function parseSafeFileSizeBytes(rawSize) {
  if (typeof rawSize === 'number') {
    return Number.isSafeInteger(rawSize) && rawSize >= 0 ? rawSize : null;
  }
  if (typeof rawSize === 'bigint') {
    return rawSize >= 0n && rawSize <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(rawSize)
      : null;
  }
  if (typeof rawSize === 'string' && /^\d+$/.test(rawSize.trim())) {
    const parsed = Number(rawSize.trim());
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function resolveDocumentType(fileExtension, mimeType) {
  const ext = typeof fileExtension === 'string' ? fileExtension.trim().toLowerCase() : '';
  const mime =
    typeof mimeType === 'string'
      ? mimeType.trim().toLowerCase().split(';')[0].trim()
      : '';

  if (ext === '.docx' || mime === DOCX_MIME_TYPE) {
    return 'DOCX';
  }
  if (ext === '.pdf' || mime === 'application/pdf') {
    return 'PDF';
  }
  return 'UNKNOWN';
}

function stripSupportedExtension(originalName) {
  if (typeof originalName !== 'string' || originalName.trim().length === 0) {
    return '';
  }
  return originalName.replace(/\.(pdf|docx)$/i, '');
}

function parseCreatedDate(createdAt) {
  if (createdAt === null || createdAt === undefined || createdAt === '') {
    return { createdAt: null, timestamp: null, dateAdded: '' };
  }

  const parsed = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) {
    return {
      createdAt: typeof createdAt === 'string' ? createdAt : null,
      timestamp: null,
      dateAdded: '',
    };
  }

  return {
    createdAt: parsed.toISOString(),
    timestamp: parsed.getTime(),
    dateAdded: parsed.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }),
  };
}

/**
 * Map a sanitized backend document DTO into the UI document shape.
 * Does not mutate the source DTO and never exposes internal storage or user fields.
 *
 * @param {Object} dto
 * @returns {Object}
 */
export function mapBackendDocumentToUi(dto) {
  if (!dto || typeof dto !== 'object') {
    throw new TypeError('Document DTO must be an object');
  }

  const fileName = typeof dto.originalName === 'string' ? dto.originalName : '';
  const sizeBytes = parseSafeFileSizeBytes(dto.fileSizeBytes);
  const { createdAt, timestamp, dateAdded } = parseCreatedDate(dto.createdAt);
  const processingStatus =
    typeof dto.processingStatus === 'string' ? dto.processingStatus : null;

  return {
    id: dto.id ?? null,
    name: stripSupportedExtension(fileName),
    fileName,
    type: resolveDocumentType(dto.fileExtension, dto.mimeType),
    size: formatDocumentSize(sizeBytes),
    sizeBytes,
    dateAdded,
    timestamp,
    createdAt,
    processingStatus,
    status: (processingStatus && STATUS_MAP[processingStatus]) || 'Unknown',
  };
}
