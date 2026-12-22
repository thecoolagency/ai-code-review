import * as nodeCrypto from 'node:crypto';

/**
 * Envelope encryption for customer API keys.
 *
 * Keys are encrypted with AES-256-GCM under a master key held in the
 * ENCRYPTION_KEY environment variable, never in the database. GCM is
 * authenticated, so a row tampered with in the database fails to decrypt
 * rather than yielding attacker-chosen plaintext.
 *
 * Every envelope is also bound to where it is stored, by passing that as
 * additional authenticated data. Authentication alone says a ciphertext was
 * produced under the master key; it does not say it belongs in the row it was
 * read from. Without this, a key copied from one installation's row into
 * another's would decrypt cleanly there, and that installation would bill its
 * reviews to the first customer's account. The context is required rather
 * than optional so that a new call site cannot silently omit it.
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
  nodeCrypto.randomBytes(KEY_LENGTH).toString('base64');

/**
 * What an envelope is bound to.
 *
 * `installationKey` for a stored customer key, `SESSION` for a signed-in
 * session cookie. A session is not stored per row, but passing a distinct
 * context keeps a session envelope from being accepted as a stored key, or
 * the other way round.
 */
export const installationKey = (installationId: number | string): string =>
  `installation:${installationId}:openai_api_key`;

export const SESSION = 'session';

export const encrypt = (plaintext: string, context: string): string => {
  const iv = nodeCrypto.randomBytes(IV_LENGTH);
  const cipher = nodeCrypto.createCipheriv(ALGORITHM, masterKey(), iv);

  cipher.setAAD(Buffer.from(context, 'utf8'));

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

export const decrypt = (envelope: string, context: string): string => {
  const parts = envelope.split('.');

  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('ciphertext is not a recognised envelope');
  }

  const [, iv, authTag, ciphertext] = parts;
  const decipher = nodeCrypto.createDecipheriv(
    ALGORITHM,
    masterKey(),
    Buffer.from(iv, 'base64url'),
  );

  decipher.setAAD(Buffer.from(context, 'utf8'));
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
    nodeCrypto.timingSafeEqual(left, left);
    return false;
  }

  return nodeCrypto.timingSafeEqual(left, right);
};
