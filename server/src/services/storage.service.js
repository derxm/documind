import { supabase } from '../config/supabase.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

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
 * Delete an object from the configured private Supabase Storage bucket.
 * Treats already-missing objects safely.
 *
 * @param {string} storageKey
 * @returns {Promise<{ deleted: boolean, alreadyMissing: boolean }>}
 */
export async function deleteObject(storageKey) {
  const safeKey = assertValidStorageKey(storageKey);
  const bucket = env.SUPABASE_STORAGE_BUCKET;

  const { error } = await supabase.storage.from(bucket).remove([safeKey]);

  if (error) {
    if (isNotFoundStorageError(error)) {
      return { deleted: true, alreadyMissing: true };
    }
    throw new AppError('Failed to delete document from storage', 502, {
      code: 'STORAGE_DELETE_FAILED',
    });
  }

  return { deleted: true, alreadyMissing: false };
}
