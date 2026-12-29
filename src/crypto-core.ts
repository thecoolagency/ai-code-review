/**
 * Envelope encryption for customer API keys: the parts both the read and the
 * write path need.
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
 *
 * Nothing here calls node:crypto. That is deliberate: see crypto-write.ts for
 * why the cipher calls are split across two modules.
 */

export const ALGORITHM = 'aes-256-gcm';
export const IV_LENGTH = 12; // 96 bits, the size GCM is specified for
export const KEY_LENGTH = 32; // 256 bits
export const VERSION = 'v1';

export class EncryptionKeyError extends Error {}

/**
 * The master key, decoded from base64.
 *
 * Read on each call rather than at module load so that a process can start
 * (and serve the webhook with an env-var key) even when no master key is
 * configured; only the paths that actually touch stored keys fail.
 */
export const masterKey = (): Buffer => {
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
