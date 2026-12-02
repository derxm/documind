import argon2 from 'argon2';

const ARGON2_OPTIONS = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,
  parallelism: 1,
});

/**
 * Hash a plaintext password using Argon2id.
 *
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new TypeError('Password must be a non-empty string');
  }

  return argon2.hash(password, ARGON2_OPTIONS);
}

/**
 * Verify a plaintext password against a stored Argon2id hash.
 * Returns false safely for invalid or malformed hashes.
 *
 * @param {string} passwordHash
 * @param {string} password
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(passwordHash, password) {
  if (
    typeof passwordHash !== 'string' ||
    !passwordHash.startsWith('$argon2id$') ||
    typeof password !== 'string' ||
    password.length === 0
  ) {
    return false;
  }

  try {
    return await argon2.verify(passwordHash, password);
  } catch {
    return false;
  }
}
