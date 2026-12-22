export declare class EncryptionKeyError extends Error {
}
export declare const hasEncryptionKey: () => boolean;
/** Generate a master key, for operators setting the App up. */
export declare const generateEncryptionKey: () => string;
/**
 * What an envelope is bound to.
 *
 * `installationKey` for a stored customer key, `SESSION` for a signed-in
 * session cookie. A session is not stored per row, but passing a distinct
 * context keeps a session envelope from being accepted as a stored key, or
 * the other way round.
 */
export declare const installationKey: (installationId: number | string) => string;
export declare const SESSION = "session";
export declare const encrypt: (plaintext: string, context: string) => string;
export declare const decrypt: (envelope: string, context: string) => string;
/**
 * Constant-time string comparison, for signed cookies and state parameters.
 *
 * timingSafeEqual throws on length mismatch, which would itself leak length,
 * so unequal lengths are compared against a same-length buffer first.
 */
export declare const safeEqual: (a: string, b: string) => boolean;
