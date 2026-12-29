/**
 * The write path: sealing a key, minting a master key, comparing secrets.
 *
 * Split out from the read path so that nothing the GitHub Action imports can
 * reach it, for a reason that is about the bundler rather than the design.
 *
 * ncc does not rewrite every node:crypto import in a module it compiles. In
 * crypto.ts it bound createDecipheriv through the external-module namespace
 * and left randomBytes, createCipheriv and timingSafeEqual as bare
 * identifiers that were declared nowhere in the eight-megabyte bundle and are
 * not Node globals — so those three threw ReferenceError when called, while
 * decrypt worked. Changing the import style (namespace, default, bare
 * `crypto` instead of `node:crypto`) made no difference to which names it
 * bound.
 *
 * It never broke anything because the Action only ever decrypts. Rather than
 * ship a bundle whose crypto half throws, the write path lives here, reached
 * only from the settings routes under api/, which are built by rollup for
 * Vercel and never pass through ncc. The Action's bundle no longer contains
 * these functions in any form, so the defect has nothing to land on.
 *
 * If ncc is ever upgraded or fixed, this split stops being load-bearing and
 * becomes merely tidy: the bot reads settings, the settings page writes them.
 * test/integration/bundle.mjs asserts the Action's bundle holds no cipher
 * calls other than decrypt's, and fails if the write path reappears there.
 */
export declare const encrypt: (plaintext: string, context: string) => string;
/** Generate a master key, for operators setting the App up. */
export declare const generateEncryptionKey: () => string;
/**
 * Compare two secrets without leaking their contents through timing.
 *
 * timingSafeEqual throws on a length mismatch, so unequal lengths are
 * compared against a same-length buffer and then rejected. That avoids the
 * exception; it does not hide the length. The early return is itself
 * observable, so callers must not treat the length of either value as
 * secret — true of the fixed-length cookies and state parameters this is
 * used for. Inputs are compared as utf8 bytes.
 */
export declare const safeEqual: (a: string, b: string) => boolean;
