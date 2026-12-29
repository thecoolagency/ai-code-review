import { createDecipheriv } from 'node:crypto';

import { ALGORITHM, VERSION, masterKey } from './crypto-core.js';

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
  const decipher = createDecipheriv(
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
