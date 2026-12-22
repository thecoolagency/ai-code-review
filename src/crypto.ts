import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Envelope encryption for customer API keys.
 *
 * Keys are encrypted with AES-256-GCM under a master key held in the
 * ENCRYPTION_KEY environment variable, never in the database. GCM is
 * authenticated, so a row tampered with in the database fails to decrypt
 * rather than yielding attacker-chosen plaintext.
 */

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96 bits, the size GCM is specified for
const KEY_LENGTH = 32; // 256 bits
const VERSION = 'v1';

export class EncryptionKeyError extends Error {}

/**
 * The master key, decoded from base64.
 *
 * Read on each call rather than at module load so that a process can start
 * (and serve the webhook with an env-var key) even when no master key is
 * configured; only the paths that actually touch stored keys fail.
 */
const masterKey = (): Buffer => {
  const configured = process.env.ENCRYPTION_KEY;

  if (!configured) {
    throw new EncryptionKeyError('ENCRYPTION_KEY is not set');
  }

  let decoded: Buffer;

  try {
    decoded = Buffer.from(configured, 'base64');
  } catch {
    throw new EncryptionKeyError('ENCRYPTION_KEY is not valid base64');
  }

  if (decoded.length !== KEY_LENGTH) {
    throw new EncryptionKeyError(
      `ENCRYPTION_KEY must decode to ${KEY_LENGTH} bytes, got ${decoded.length}`,
    );
  }

  return decoded;
};

export const hasEncryptionKey = (): boolean => {
  try {
    masterKey();
    return true;
  } catch {
    return false;
  }
};

/** Generate a master key, for operators setting the App up. */
export const generateEncryptionKey = (): string =>
  randomBytes(KEY_LENGTH).toString('base64');

export const encrypt = (plaintext: string): string => {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, masterKey(), iv);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);

  return [
    VERSION,
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
};

export const decrypt = (envelope: string): string => {
  const parts = envelope.split('.');

  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('ciphertext is not a recognised envelope');
  }

  const [, iv, authTag, ciphertext] = parts;
  const decipher = createDecipheriv(
    ALGORITHM,
    masterKey(),
    Buffer.from(iv, 'base64url'),
  );

  decipher.setAuthTag(Buffer.from(authTag, 'base64url'));

  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
};

/**
 * Constant-time string comparison, for signed cookies and state parameters.
 *
 * timingSafeEqual throws on length mismatch, which would itself leak length,
 * so unequal lengths are compared against a same-length buffer first.
 */
export const safeEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');

  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }

  return timingSafeEqual(left, right);
};
