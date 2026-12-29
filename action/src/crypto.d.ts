/**
 * The read path: turning a stored envelope back into a key.
 *
 * This is the only crypto the GitHub Action reaches. It is kept apart from the
 * write path (crypto-write.ts) so the Action's bundle cannot contain the
 * write path at all — see that file for what goes wrong when it does.
 */
export { EncryptionKeyError, SESSION, hasEncryptionKey, installationKey, } from './crypto-core.js';
export declare const decrypt: (envelope: string, context: string) => string;
