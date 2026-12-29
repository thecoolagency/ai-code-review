/**
 * Envelope encryption for customer API keys: the parts both the read and the
 * write path need.
 *
 * Keys are encrypted with AES-256-GCM under a master key held in the
 * ENCRYPTION_KEY environment variable, never in the database. GCM is
 * authenticated, so a row edited in the database fails to decrypt rather
 * than yielding attacker-chosen plaintext.
 *
 * What that does not cover, since the claim is easy to over-read: someone who
 * can write to the table can still delete a row, and can still put back an
 * older envelope that was genuinely encrypted for the same installation —
 * both are authentic ciphertexts, so neither is detectable here. A counter
 * inside the envelope would not fix the rollback either, which is what the
 * previous version of this comment claimed: whoever restores the old
 * ciphertext restores its counter with it, since they are the same bytes.
 * Catching it needs a monotonic value kept somewhere that cannot be rolled
 * back alongside the row. Raised on PR #6, correcting the commit before it.
 * Forging a new value, moving one between installations, or editing one in
 * place are all caught.
 *
 * Every envelope is also bound to where it is stored, by passing that as
 * additional authenticated data. Authentication alone says a ciphertext was
 * produced under the master key; it does not say it belongs in the row it was
 * read from. Without this, a key copied from one installation's row into
 * another's would decrypt cleanly there, and that installation would bill its
 * reviews to the first customer's account. The context is required rather
 * than optional so that a new call site cannot silently omit it.
 *
 * The binding is to the installation id, not to the deployment, so it does
 * not separate two deployments that share an ENCRYPTION_KEY and a database
 * restored between them: the same installation's envelope is valid in both.
 * Binding to a deployment identifier as well would fix that, at the cost of
 * making the key and that identifier a matched pair an operator has to keep
 * together. Not done; the guarantee is "same key domain, different row".
 * Raised on PR #6.
 *
 * Nothing here calls node:crypto. That is deliberate: see crypto-write.ts for
 * why the cipher calls are split across two modules.
 */

export const ALGORITHM = 'aes-256-gcm';
export const IV_LENGTH = 12; // 96 bits, the size GCM is specified for
export const KEY_LENGTH = 32; // 256 bits
export const TAG_LENGTH = 16; // GCM's full tag; a shorter one weakens it
export const VERSION = 'v1';

export class EncryptionKeyError extends Error {}

/**
 * Decode a candidate master key, or say why it cannot be one.
 *
 * Takes the value rather than reading the environment, so a caller holding a
 * key from somewhere else — a preflight check validating a deployment's
 * configuration, say — gets a verdict on the key it is actually holding.
 * masterKey() is this applied to ENCRYPTION_KEY.
 */
export const decodeMasterKey = (
  configured: string | undefined,
  name = 'ENCRYPTION_KEY',
): Buffer => {
  if (!configured || configured.trim() === '') {
    throw new EncryptionKeyError(`${name} is not set`);
  }

  // Buffer.from(x, 'base64') never throws: it silently drops characters
  // outside the alphabet, so "abc!!def" decodes as "abcdef" and a key with a
  // stray character in it can still come out the right length and be accepted
  // as a different key. Checking the alphabet is what makes that loud. Both
  // the standard and URL-safe alphabets are allowed, with or without padding,
  // because an operator may paste either and both decode correctly.
  //
  // What this cannot catch: a typo that is itself valid base64 of the right
  // length. That is a legitimate 32-byte key, just not the right one, and no
  // amount of validation distinguishes it from the intended one — it shows up
  // as every stored row failing to decrypt. Hence the rotation warning in the
  // README rather than a promise of safety here.
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(configured.trim())) {
    throw new EncryptionKeyError(
      `${name} is not base64: it contains characters outside the ` +
        'alphabet, which would be silently dropped',
    );
  }

  const decoded = Buffer.from(configured.trim(), 'base64');

  if (decoded.length !== KEY_LENGTH) {
    throw new EncryptionKeyError(
      `${name} must decode to ${KEY_LENGTH} bytes, got ${decoded.length}`,
    );
  }

  return decoded;
};

/**
 * The master key, decoded from base64.
 *
 * Read on each call rather than at module load so that a process can start
 * (and serve the webhook with an env-var key) even when no master key is
 * configured; only the paths that actually touch stored keys fail.
 */
export const masterKey = (): Buffer =>
  decodeMasterKey(process.env.ENCRYPTION_KEY);

export const hasEncryptionKey = (): boolean => {
  try {
    masterKey();
    return true;
  } catch (error) {
    // Only a key problem answers "no". A bare catch here would also swallow
    // anything unexpected thrown on the way — a bug added to masterKey later,
    // say — and report a missing key, sending an operator after the wrong
    // thing entirely. Raised on PR #6.
    if (error instanceof EncryptionKeyError) {
      return false;
    }

    throw error;
  }
};

/**
 * What an envelope is bound to.
 *
 * `installationKey` for a stored customer key, `SESSION` for a signed-in
 * session cookie. A session is not stored per row, but passing a distinct
 * context keeps a session envelope from being accepted as a stored key, or
 * the other way round.
 *
 * The id is a number rather than `number | string` so that 1 and "1" cannot
 * produce the same context from two call sites that disagree about the type.
 */
export const installationKey = (installationId: number): string => {
  // The AAD is what binds a stored key to one installation, so everything the
  // row-binding guarantee rests on comes down to this string. TypeScript's
  // `number` does not get us there: NaN, Infinity, 1.5 and -1 are all numbers,
  // and each would produce an envelope that no sane later call could reproduce
  // — `installation:NaN:openai_api_key` is a context, and a stable one, so the
  // failure would not even be loud. Raised on PR #6.
  //
  // A GitHub installation id is a positive integer, so require exactly that
  // and fail here rather than three layers down at a decrypt that cannot
  // explain itself.
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    throw new TypeError(
      `installation id must be a positive whole number, got ${installationId}`,
    );
  }

  return `installation:${installationId}:openai_api_key`;
};

export const SESSION = 'session';
