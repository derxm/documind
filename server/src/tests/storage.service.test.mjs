import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/documind_ai_test';
process.env.JWT_ACCESS_SECRET ??= 'test_jwt_access_secret_with_at_least_32_characters';
process.env.SUPABASE_URL ??= 'https://testproject.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key-for-unit-tests';
process.env.SUPABASE_STORAGE_BUCKET ??= 'documind-documents';

const { supabase } = await import('../config/supabase.js');
const {
  deleteObject,
  downloadObject,
} = await import('../services/storage.service.js');
const { AppError } = await import('../utils/AppError.js');
const { MAX_FILE_SIZE_BYTES } = await import('../utils/documentValidation.js');

const STORAGE_KEY = 'users/user-id/documents/document-id/file.pdf';
const GENERIC_ERROR_MESSAGE = 'Failed to delete document from storage';
const GENERIC_DOWNLOAD_ERROR_MESSAGE = 'Failed to download document from private storage';

function stubRemove(t, remove) {
  const buckets = [];
  t.mock.method(supabase.storage, 'from', (bucket) => {
    buckets.push(bucket);
    return { remove };
  });
  return buckets;
}

function stubDownload(t, download) {
  const buckets = [];
  t.mock.method(supabase.storage, 'from', (bucket) => {
    buckets.push(bucket);
    return { download };
  });
  return buckets;
}

function assertSanitizedDeleteError(error, sensitiveValue) {
  assert.ok(error instanceof AppError);
  assert.equal(error.statusCode, 502);
  assert.equal(error.code, 'STORAGE_DELETE_FAILED');
  assert.equal(error.message, GENERIC_ERROR_MESSAGE);
  assert.equal(error.details, null);
  assert.equal(error.cause, undefined);
  assert.equal(error.stack.includes(sensitiveValue), false);
  assert.equal(JSON.stringify(error).includes(sensitiveValue), false);
}

describe('storage service — deleteObject', () => {
  it('converts returned provider errors into a generic storage error', async (t) => {
    const sensitiveMessage = 'provider rejected delete for private-bucket/private-key';
    const providerError = {
      message: sensitiveMessage,
      statusCode: 503,
      response: { payload: sensitiveMessage },
    };
    const buckets = stubRemove(t, async () => ({ error: providerError }));

    await assert.rejects(
      () => deleteObject(STORAGE_KEY),
      (error) => {
        assertSanitizedDeleteError(error, sensitiveMessage);
        assert.equal(error.providerError, undefined);
        return true;
      }
    );

    assert.deepEqual(buckets, ['documind-documents']);
  });

  it('sanitizes rejected provider Errors without logging their details', async (t) => {
    const sensitiveMessage = 'provider response includes private-bucket/private-key';
    const providerError = new Error(sensitiveMessage);
    providerError.statusCode = 503;
    providerError.response = { payload: sensitiveMessage };
    const logged = [];
    t.mock.method(console, 'error', (...args) => logged.push(args));
    stubRemove(t, async () => {
      throw providerError;
    });

    await assert.rejects(
      () => deleteObject(STORAGE_KEY),
      (error) => {
        assertSanitizedDeleteError(error, sensitiveMessage);
        assert.equal(error.response, undefined);
        return true;
      }
    );

    assert.deepEqual(logged, []);
  });

  it('sanitizes rejected non-Error provider values without logging their details', async (t) => {
    const sensitiveMessage = 'private provider payload for private-bucket/private-key';
    const providerFailure = {
      message: sensitiveMessage,
      payload: { detail: sensitiveMessage },
    };
    const logged = [];
    t.mock.method(console, 'error', (...args) => logged.push(args));
    stubRemove(t, async () => {
      throw providerFailure;
    });

    await assert.rejects(
      () => deleteObject(STORAGE_KEY),
      (error) => {
        assertSanitizedDeleteError(error, sensitiveMessage);
        assert.equal(error.payload, undefined);
        return true;
      }
    );

    assert.deepEqual(logged, []);
  });

  it('treats a missing storage object as an idempotent deletion', async (t) => {
    stubRemove(t, async () => ({
      error: { message: 'Object not found', statusCode: 404 },
    }));

    assert.deepEqual(await deleteObject(STORAGE_KEY), {
      deleted: true,
      alreadyMissing: true,
    });
  });

  describe('storage service — downloadObject', () => {
    it('downloads from the configured bucket and returns a Node Buffer', async (t) => {
      const contents = Buffer.from('private document bytes');
      let downloadedKey;
      const buckets = stubDownload(t, async (storageKey) => {
        downloadedKey = storageKey;
        return { data: new Blob([contents]), error: null };
      });

      const result = await downloadObject({ storageKey: STORAGE_KEY });

      assert.ok(Buffer.isBuffer(result));
      assert.deepEqual(result, contents);
      assert.equal(downloadedKey, STORAGE_KEY);
      assert.deepEqual(buckets, ['documind-documents']);
    });

    it('rejects empty objects with a controlled error', async (t) => {
      stubDownload(t, async () => ({ data: new Blob([]), error: null }));

      await assert.rejects(
        () => downloadObject({ storageKey: STORAGE_KEY }),
        (error) =>
          error instanceof AppError &&
          error.statusCode === 502 &&
          error.code === 'STORAGE_OBJECT_EMPTY'
      );
    });

    it('rejects objects larger than the upload limit without truncating them', async (t) => {
      const oversized = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1);
      const providerData = {
        size: 1,
        arrayBuffer: async () =>
          oversized.buffer.slice(
            oversized.byteOffset,
            oversized.byteOffset + oversized.byteLength
          ),
      };
      stubDownload(t, async () => ({ data: providerData, error: null }));

      await assert.rejects(
        () => downloadObject({ storageKey: STORAGE_KEY }),
        (error) =>
          error instanceof AppError &&
          error.statusCode === 413 &&
          error.code === 'STORAGE_OBJECT_TOO_LARGE'
      );
      assert.equal(oversized.length, MAX_FILE_SIZE_BYTES + 1);
    });

    it('sanitizes returned provider errors', async (t) => {
      const sensitiveMessage = 'provider response exposes private-bucket/private-key';
      const providerError = {
        message: sensitiveMessage,
        response: { payload: sensitiveMessage },
      };
      stubDownload(t, async () => ({ data: null, error: providerError }));

      await assert.rejects(
        () => downloadObject({ storageKey: STORAGE_KEY }),
        (error) => {
          assert.ok(error instanceof AppError);
          assert.equal(error.statusCode, 502);
          assert.equal(error.code, 'STORAGE_DOWNLOAD_FAILED');
          assert.equal(error.message, GENERIC_DOWNLOAD_ERROR_MESSAGE);
          assert.equal(error.details, null);
          assert.equal(error.cause, undefined);
          assert.equal(JSON.stringify(error).includes(sensitiveMessage), false);
          return true;
        }
      );
    });

    it('sanitizes rejected provider promises without logging provider details', async (t) => {
      const sensitiveMessage = 'provider rejected request for private-bucket/private-key';
      const logged = [];
      t.mock.method(console, 'error', (...args) => logged.push(args));
      stubDownload(t, async () => {
        throw new Error(sensitiveMessage);
      });

      await assert.rejects(
        () => downloadObject({ storageKey: STORAGE_KEY }),
        (error) => {
          assert.ok(error instanceof AppError);
          assert.equal(error.statusCode, 502);
          assert.equal(error.code, 'STORAGE_DOWNLOAD_FAILED');
          assert.equal(error.message, GENERIC_DOWNLOAD_ERROR_MESSAGE);
          assert.equal(error.cause, undefined);
          assert.equal(error.stack.includes(sensitiveMessage), false);
          return true;
        }
      );
      assert.deepEqual(logged, []);
    });

    it('rejects unexpected provider response shapes safely', async (t) => {
      stubDownload(t, async () => ({ data: { body: 'not a supported byte source' }, error: null }));

      await assert.rejects(
        () => downloadObject({ storageKey: STORAGE_KEY }),
        (error) =>
          error instanceof AppError &&
          error.statusCode === 502 &&
          error.code === 'STORAGE_DOWNLOAD_FAILED' &&
          error.message === GENERIC_DOWNLOAD_ERROR_MESSAGE
      );
    });
  });

  it('preserves the successful deletion result', async (t) => {
    const calls = [];
    const buckets = stubRemove(t, async (keys) => {
      calls.push(keys);
      return { data: [], error: null };
    });

    assert.deepEqual(await deleteObject(STORAGE_KEY), {
      deleted: true,
      alreadyMissing: false,
    });
    assert.deepEqual(buckets, ['documind-documents']);
    assert.deepEqual(calls, [[STORAGE_KEY]]);
  });
});
