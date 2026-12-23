import { supabase } from '../config/supabase.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { MAX_FILE_SIZE_BYTES } from '../utils/documentValidation.js';

const DEFAULT_SIGNED_URL_TTL_SECONDS = 60;
const MAX_SIGNED_URL_TTL_SECONDS = 300;

function assertValidStorageKey(storageKey) {
  if (typeof storageKey !== 'string' || storageKey.trim().length === 0) {
    throw new AppError('Invalid storage key', 400, { code: 'INVALID_STORAGE_KEY' });
  }
  return storageKey.trim();
}

function isNotFoundStorageError(error) {
  const status = error?.statusCode ?? error?.status;
  const msg = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  return status === 404 || status === '404' || msg.includes('not found');
}

function createStorageDeleteError() {
  return new AppError('Failed to delete document from storage', 502, {
    code: 'STORAGE_DELETE_FAILED',
  });
}

function createStorageDownloadError() {
  return new AppError('Failed to download document from private storage', 502, {
    code: 'STORAGE_DOWNLOAD_FAILED',
  });
}

async function toNodeBuffer(data) {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (data instanceof Uint8Array) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data);
  }
  if (data && typeof data.arrayBuffer === 'function') {
    const arrayBuffer = await data.arrayBuffer();
    if (arrayBuffer instanceof ArrayBuffer) {
      return Buffer.from(arrayBuffer);
    }
  }
  return null;
}

/**
 * Upload a file buffer to the configured private Supabase Storage bucket.
 * Never overwrites existing objects and never makes objects public.
 *
 * @param {Object} params
 * @param {Buffer} params.buffer
 * @param {string} params.storageKey
 * @param {string} params.mimeType
 * @returns {Promise<{ storageProvider: 'SUPABASE', storageBucket: string, storageKey: string }>}
 */
export async function uploadObject({ buffer, storageKey, mimeType }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError('Upload payload must be a non-empty buffer', 400, {
      code: 'INVALID_UPLOAD_BUFFER',
    });
  }

  const safeKey = assertValidStorageKey(storageKey);

  if (typeof mimeType !== 'string' || mimeType.trim().length === 0) {
    throw new AppError('MIME type is required for storage upload', 400, {
      code: 'INVALID_MIME_TYPE',
    });
  }

  const bucket = env.SUPABASE_STORAGE_BUCKET;
  const { data, error } = await supabase.storage.from(bucket).upload(safeKey, buffer, {
    contentType: mimeType.trim(),
    upsert: false,
  });

  if (error) {
    throw new AppError('Failed to store document in private storage', 502, {
      code: 'STORAGE_UPLOAD_FAILED',
    });
  }

  return {
    storageProvider: 'SUPABASE',
    storageBucket: bucket,
    storageKey: data?.path || safeKey,
  };
}

/**
 * Generate a short-lived signed download URL for an object in the private bucket.
 *
 * @param {string} storageKey
 * @param {number} [expiresInSeconds=60]
 * @returns {Promise<{ signedUrl: string, expiresIn: number }>}
 */
export async function createSignedDownloadUrl(
  storageKey,
  expiresInSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS
) {
  const safeKey = assertValidStorageKey(storageKey);

  const requestedTtl = Number(expiresInSeconds);
  if (!Number.isFinite(requestedTtl) || requestedTtl <= 0) {
    throw new AppError('Signed URL expiry must be a positive number of seconds', 400, {
      code: 'INVALID_SIGNED_URL_EXPIRY',
    });
  }

  const boundedTtl = Math.min(Math.floor(requestedTtl), MAX_SIGNED_URL_TTL_SECONDS);
  const bucket = env.SUPABASE_STORAGE_BUCKET;

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(safeKey, boundedTtl, { download: true });

  if (error || !data?.signedUrl) {
    if (error && isNotFoundStorageError(error)) {
      throw new AppError('Document file was not found in storage', 404, {
        code: 'STORAGE_OBJECT_NOT_FOUND',
      });
    }
    throw new AppError('Failed to generate document download URL', 502, {
      code: 'STORAGE_SIGNED_URL_FAILED',
    });
  }

  return {
    signedUrl: data.signedUrl,
    expiresIn: boundedTtl,
  };
}

/**
 * Download an object from the configured private Supabase Storage bucket.
 *
 * Supabase may buffer the object before returning it; the actual Buffer size is
 * checked here, but this method cannot prevent that initial provider allocation.
 *
 * @param {{ storageKey: string }} params
 * @returns {Promise<Buffer>}
 */
export async function downloadObject({ storageKey }) {
  const safeKey = assertValidStorageKey(storageKey);
  const bucket = env.SUPABASE_STORAGE_BUCKET;

  let result;
  try {
    result = await supabase.storage.from(bucket).download(safeKey);
  } catch {
    throw createStorageDownloadError();
  }

  if (!result || typeof result !== 'object') {
    throw createStorageDownloadError();
  }

  if (result.error) {
    if (isNotFoundStorageError(result.error)) {
      throw new AppError('Document file was not found in storage', 404, {
        code: 'STORAGE_OBJECT_NOT_FOUND',
      });
    }
    throw createStorageDownloadError();
  }

  let buffer;
  try {
    buffer = await toNodeBuffer(result.data);
  } catch {
    throw createStorageDownloadError();
  }

  if (!Buffer.isBuffer(buffer)) {
    throw createStorageDownloadError();
  }
  if (buffer.length === 0) {
    throw new AppError('Downloaded document is empty', 502, {
      code: 'STORAGE_OBJECT_EMPTY',
    });
  }
  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    throw new AppError('Downloaded document exceeds the maximum allowed size', 413, {
      code: 'STORAGE_OBJECT_TOO_LARGE',
    });
  }

  return buffer;
}

/**
 * Delete an object from the configured private Supabase Storage bucket.
 * Treats already-missing objects safely.
 *
 * @param {string} storageKey
 * @returns {Promise<{ deleted: boolean, alreadyMissing: boolean }>}
 */
export async function deleteObject(storageKey) {
  const safeKey = assertValidStorageKey(storageKey);
  const bucket = env.SUPABASE_STORAGE_BUCKET;

  let removalResult;
  try {
    removalResult = await supabase.storage.from(bucket).remove([safeKey]);
  } catch {
    throw createStorageDeleteError();
  }

  const { error } = removalResult;

  if (error) {
    if (isNotFoundStorageError(error)) {
      return { deleted: true, alreadyMissing: true };
    }
    throw createStorageDeleteError();
  }

  return { deleted: true, alreadyMissing: false };
}
