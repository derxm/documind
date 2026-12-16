import crypto from 'node:crypto';
import { ProcessingStatus, StorageProvider } from '@prisma/client';
import { prisma as defaultPrisma } from '../config/prisma.js';
import { uploadObject as defaultUploadObject, deleteObject as defaultDeleteObject } from './storage.service.js';
import { AppError } from '../utils/AppError.js';
import { sanitizeOriginalFilename, generateDocumentStorageKey } from '../utils/fileSecurity.js';
import { MAX_FILE_SIZE_BYTES } from '../utils/documentValidation.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FILE_TYPE_EXTENSION_MAP = Object.freeze({
  PDF: '.pdf',
  DOCX: '.docx',
});

const SORT_FIELD_MAP = Object.freeze({
  createdAt: 'createdAt',
  originalName: 'originalName',
  fileSizeBytes: 'fileSizeBytes',
});

function extractFileExtension(filename) {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0) return '';
  return filename.slice(idx).toLowerCase();
}

function normalizeMimeType(mimetype) {
  return mimetype.trim().toLowerCase().split(';')[0].trim();
}

/**
 * Map a Prisma Document record into a safe client-facing DTO.
 * Converts BigInt fileSizeBytes to a safe JavaScript number and omits
 * internal storage keys, buckets, checksums, and provider metadata.
 *
 * @param {Object} document
 * @returns {Object}
 */
export function toDocumentDto(document) {
  if (!document || typeof document !== 'object') {
    throw new AppError('Invalid document record.', 500, {
      code: 'INVALID_DOCUMENT_RECORD',
    });
  }

  const rawSize = document.fileSizeBytes;
  let fileSizeBytes;

  if (typeof rawSize === 'bigint') {
    if (rawSize < 0n || rawSize > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError('Document file size exceeds safe integer bounds.', 500, {
        code: 'UNSAFE_FILE_SIZE',
      });
    }
    fileSizeBytes = Number(rawSize);
  } else if (typeof rawSize === 'number') {
    if (!Number.isSafeInteger(rawSize) || rawSize < 0) {
      throw new AppError('Document file size is not a safe integer.', 500, {
        code: 'UNSAFE_FILE_SIZE',
      });
    }
    fileSizeBytes = rawSize;
  } else {
    throw new AppError('Document file size is invalid.', 500, {
      code: 'UNSAFE_FILE_SIZE',
    });
  }

  return {
    id: document.id,
    originalName: document.originalName,
    mimeType: document.mimeType,
    fileExtension: document.fileExtension,
    fileSizeBytes,
    processingStatus: document.processingStatus,
    createdAt:
      document.createdAt instanceof Date
        ? document.createdAt.toISOString()
        : document.createdAt,
    updatedAt:
      document.updatedAt instanceof Date
        ? document.updatedAt.toISOString()
        : document.updatedAt,
  };
}

/**
 * Factory for the document service, allowing dependency injection in unit tests.
 */
export function createDocumentService({
  prismaClient = defaultPrisma,
  storageService = {
    uploadObject: defaultUploadObject,
    deleteObject: defaultDeleteObject,
  },
  logger = console,
} = {}) {
  /**
   * Upload a validated document file to private Supabase Storage and persist
   * its metadata record in PostgreSQL via Prisma.
   *
   * @param {Object} params
   * @param {string} params.userId - Authenticated user ID from req.user.id
   * @param {Object} params.file   - Validated multer MemoryStorage file object
   * @returns {Promise<Object>}    - Sanitized document DTO
   */
  async function uploadDocument({ userId, file }) {
    if (typeof userId !== 'string' || !UUID_REGEX.test(userId.trim())) {
      throw new AppError('Valid authenticated user ID is required.', 401, {
        code: 'UNAUTHORIZED',
      });
    }

    const authenticatedUserId = userId.trim();

    if (
      !file ||
      typeof file !== 'object' ||
      !Buffer.isBuffer(file.buffer) ||
      typeof file.originalname !== 'string' ||
      typeof file.mimetype !== 'string'
    ) {
      throw new AppError('A valid uploaded file is required.', 400, {
        code: 'FILE_MISSING',
      });
    }

    if (file.buffer.length === 0 || file.size === 0) {
      throw new AppError('Uploaded file is empty.', 400, {
        code: 'FILE_EMPTY',
      });
    }

    if (file.buffer.length > MAX_FILE_SIZE_BYTES) {
      throw new AppError(
        `File exceeds the maximum allowed size of ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB.`,
        413,
        { code: 'FILE_TOO_LARGE' },
      );
    }

    const documentId = crypto.randomUUID();
    const sanitizedOriginalName = sanitizeOriginalFilename(file.originalname);
    const fileExtension = extractFileExtension(sanitizedOriginalName);
    const mimeType = normalizeMimeType(file.mimetype);
    const checksumSha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const storageKey = generateDocumentStorageKey({
      userId: authenticatedUserId,
      documentId,
      originalName: file.originalname,
    });

    // 1. Upload binary buffer to private Supabase Storage
    const uploadResult = await storageService.uploadObject({
      buffer: file.buffer,
      storageKey,
      mimeType,
    });

    // 2. Persist metadata record in PostgreSQL; compensate by deleting storage object on failure
    try {
      const createdDocument = await prismaClient.document.create({
        data: {
          id: documentId,
          userId: authenticatedUserId,
          originalName: sanitizedOriginalName,
          storageKey: uploadResult.storageKey,
          storageProvider: StorageProvider.SUPABASE,
          storageBucket: uploadResult.storageBucket,
          mimeType,
          fileExtension,
          fileSizeBytes: BigInt(file.buffer.length),
          checksumSha256,
          processingStatus: ProcessingStatus.PENDING,
        },
      });

      return toDocumentDto(createdDocument);
    } catch (dbError) {
      try {
        await storageService.deleteObject(uploadResult.storageKey);
      } catch (cleanupError) {
        logger.error('[Document Service] Storage rollback cleanup failed', {
          documentId,
          code: cleanupError?.code || 'CLEANUP_ERROR',
        });
      }

      throw dbError;
    }
  }

  /**
   * List active documents owned by the authenticated user with filtering,
   * sorting, pagination, and unfiltered active-document statistics.
   *
   * @param {Object} params
   * @param {string} params.userId
   * @param {Object} [params.query]
   * @returns {Promise<{ documents: Array<Object>, pagination: Object, statistics: Object }>}
   */
  async function listDocuments({ userId, query = {} }) {
    if (typeof userId !== 'string' || !UUID_REGEX.test(userId.trim())) {
      throw new AppError('Valid authenticated user ID is required.', 401, {
        code: 'UNAUTHORIZED',
      });
    }

    const authenticatedUserId = userId.trim();
    const {
      page = 1,
      limit = 10,
      search,
      status,
      type,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;

    const skip = (page - 1) * limit;
    if (!Number.isSafeInteger(skip) || skip < 0 || !Number.isSafeInteger(limit) || limit < 1) {
      throw new AppError('Invalid pagination parameters.', 400, {
        code: 'INVALID_PAGINATION',
      });
    }

    const baseWhere = {
      userId: authenticatedUserId,
      deletedAt: null,
    };

    const filteredWhere = {
      ...baseWhere,
      ...(search ? { originalName: { contains: search, mode: 'insensitive' } } : {}),
      ...(status && ProcessingStatus[status]
        ? { processingStatus: ProcessingStatus[status] }
        : {}),
      ...(type && FILE_TYPE_EXTENSION_MAP[type]
        ? { fileExtension: FILE_TYPE_EXTENSION_MAP[type] }
        : {}),
    };

    const sortField = SORT_FIELD_MAP[sortBy] || 'createdAt';
    const orderBy = [{ [sortField]: sortOrder }, { id: 'desc' }];

    const [rows, totalCount, groupedCounts] = await Promise.all([
      prismaClient.document.findMany({
        where: filteredWhere,
        orderBy,
        skip,
        take: limit,
      }),
      prismaClient.document.count({
        where: filteredWhere,
      }),
      prismaClient.document.groupBy({
        by: ['processingStatus'],
        where: baseWhere,
        _count: { _all: true },
      }),
    ]);

    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / limit);

    const countsByStatus = {
      [ProcessingStatus.PENDING]: 0,
      [ProcessingStatus.PROCESSING]: 0,
      [ProcessingStatus.COMPLETED]: 0,
      [ProcessingStatus.FAILED]: 0,
    };

    for (const row of groupedCounts) {
      if (row.processingStatus in countsByStatus) {
        countsByStatus[row.processingStatus] = row._count._all;
      }
    }

    const processed = countsByStatus[ProcessingStatus.COMPLETED];
    const processing =
      countsByStatus[ProcessingStatus.PENDING] + countsByStatus[ProcessingStatus.PROCESSING];
    const failed = countsByStatus[ProcessingStatus.FAILED];
    const total = processed + processing + failed;

    return {
      documents: rows.map(toDocumentDto),
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
      statistics: {
        total,
        processed,
        processing,
        failed,
      },
    };
  }

  return {
    uploadDocument,
    listDocuments,
    toDocumentDto,
  };
}

const defaultDocumentService = createDocumentService();

export const uploadDocument = defaultDocumentService.uploadDocument;
export const listDocuments = defaultDocumentService.listDocuments;
