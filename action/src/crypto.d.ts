export declare class EncryptionKeyError extends Error {
}
export declare const hasEncryptionKey: () => boolean;
/** Generate a master key, for operators setting the App up. */
export declare const generateEncryptionKey: () => string;
export declare const encrypt: (plaintext: string) => string;
export declare const decrypt: (envelope: string) => string;
/**
 * Constant-time string comparison, for signed cookies and state parameters.
 *
 * timingSafeEqual throws on length mismatch, which would itself leak length,
 * so unequal lengths are compared against a same-length buffer first.
 */
export declare const safeEqual: (a: string, b: string) => boolean;
