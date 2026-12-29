import { createDecipheriv } from 'node:crypto';

import {
  ALGORITHM,
  IV_LENGTH,
  TAG_LENGTH,
  VERSION,
  masterKey,
} from './crypto-core.js';

/**
 * The read path: turning a stored envelope back into a key.
 *
 * This is the only crypto the GitHub Action reaches. It is kept apart from the
 * write path (crypto-write.ts) so the Action's bundle cannot contain the
 * write path at all — see that file for what goes wrong when it does.
 */

export {
  EncryptionKeyError,
  SESSION,
  hasEncryptionKey,
  installationKey,
} from './crypto-core.js';

export const decrypt = (envelope: string, context: string): string => {
  const parts = envelope.split('.');

  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('ciphertext is not a recognised envelope');
  }

  const [, iv, authTag, ciphertext] = parts;

  // Check the sizes before handing them to the cipher. Node accepts an
  // 11-byte IV and an 8-byte tag for AES-256-GCM without complaint, and a
  // truncated tag weakens the authentication this whole scheme rests on —
  // forgery resistance drops with every byte dropped. base64url decoding is
  // permissive too, so a mangled field arrives as a short buffer rather than
  // an error. Rejecting here turns all of that into one clear failure instead
  // of a confusing one at final(). Raised by a reviewer on PR #6.
  const ivBytes = Buffer.from(iv, 'base64url');
  const tagBytes = Buffer.from(authTag, 'base64url');
  const bodyBytes = Buffer.from(ciphertext, 'base64url');

  if (ivBytes.length !== IV_LENGTH) {
    throw new Error(
      `ciphertext envelope has a ${ivBytes.length}-byte IV, expected ${IV_LENGTH}`,
    );
  }

  if (tagBytes.length !== TAG_LENGTH) {
    throw new Error(
      `ciphertext envelope has a ${tagBytes.length}-byte authentication tag, expected ${TAG_LENGTH}`,
    );
  }

  if (bodyBytes.length === 0) {
    throw new Error('ciphertext envelope carries no ciphertext');
  }

  const decipher = createDecipheriv(ALGORITHM, masterKey(), ivBytes);

  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(tagBytes);

  return Buffer.concat([decipher.update(bodyBytes), decipher.final()]).toString(
    'utf8',
  );
};
