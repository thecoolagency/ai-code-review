import {
  decrypt,
  encrypt,
  EncryptionKeyError,
  generateEncryptionKey,
  hasEncryptionKey,
  safeEqual,
} from '../src/crypto';

const KEY = 'K'.repeat(43) + '='; // 32 bytes once base64-decoded
const OTHER_KEY = 'Z'.repeat(43) + '=';

describe('crypto', () => {
  const original = process.env.ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = KEY;
  });

  afterAll(() => {
    if (original === undefined) {
      delete process.env.ENCRYPTION_KEY;
    } else {
      process.env.ENCRYPTION_KEY = original;
    }
  });

  test('round-trips a key', () => {
    const secret = 'sk-proj-abcdef0123456789';

    expect(decrypt(encrypt(secret))).toBe(secret);
  });

  test('produces a different envelope each time', () => {
    // A fresh IV per encryption, so two rows holding the same key do not
    // look the same in the database.
    expect(encrypt('same-input')).not.toBe(encrypt('same-input'));
  });

  test('never embeds the plaintext in the envelope', () => {
    expect(encrypt('sk-sentinel-value')).not.toContain('sentinel');
  });

  test('rejects an envelope encrypted under a different key', () => {
    const envelope = encrypt('sk-secret');
    process.env.ENCRYPTION_KEY = OTHER_KEY;

    expect(() => decrypt(envelope)).toThrow();
  });

  /**
   * Alter one character in the middle of a base64url field. The *last*
   * character of a field whose byte length is not a multiple of 3 carries
   * bits that decoding discards, so changing it can leave the decoded bytes
   * identical — which looks like a missing integrity check but is not one.
   */
  const tamper = (field: string): string => {
    const at = Math.floor(field.length / 2);
    const replacement = field[at] === 'A' ? 'B' : 'A';

    return field.slice(0, at) + replacement + field.slice(at + 1);
  };

  test('rejects a tampered ciphertext rather than returning garbage', () => {
    const [version, iv, tag, ciphertext] = encrypt(
      'sk-a-long-enough-secret-to-tamper-with',
    ).split('.');

    expect(() =>
      decrypt([version, iv, tag, tamper(ciphertext)].join('.')),
    ).toThrow();
  });

  test('rejects a tampered auth tag', () => {
    const [version, iv, tag, ciphertext] = encrypt('sk-secret').split('.');

    expect(() =>
      decrypt([version, iv, tamper(tag), ciphertext].join('.')),
    ).toThrow();
  });

  test('rejects a tampered IV', () => {
    const [version, iv, tag, ciphertext] = encrypt('sk-secret').split('.');

    expect(() =>
      decrypt([version, tamper(iv), tag, ciphertext].join('.')),
    ).toThrow();
  });

  test('rejects a malformed envelope', () => {
    expect(() => decrypt('not-an-envelope')).toThrow(/recognised envelope/);
    expect(() => decrypt('v2.a.b.c')).toThrow(/recognised envelope/);
  });

  describe('master key validation', () => {
    test('requires the key to be set', () => {
      delete process.env.ENCRYPTION_KEY;

      expect(() => encrypt('x')).toThrow(EncryptionKeyError);
      expect(hasEncryptionKey()).toBe(false);
    });

    test('requires 32 bytes', () => {
      process.env.ENCRYPTION_KEY = Buffer.from('too short').toString('base64');

      expect(() => encrypt('x')).toThrow(/must decode to 32 bytes/);
      expect(hasEncryptionKey()).toBe(false);
    });

    test('accepts a generated key', () => {
      process.env.ENCRYPTION_KEY = generateEncryptionKey();

      expect(hasEncryptionKey()).toBe(true);
      expect(decrypt(encrypt('sk-generated'))).toBe('sk-generated');
    });
  });

  describe('safeEqual', () => {
    test('compares equal strings', () => {
      expect(safeEqual('abc', 'abc')).toBe(true);
    });

    test('rejects different strings of equal length', () => {
      expect(safeEqual('abc', 'abd')).toBe(false);
    });

    test('rejects different lengths without throwing', () => {
      // timingSafeEqual throws on a length mismatch, so this must be handled.
      expect(safeEqual('abc', 'abcd')).toBe(false);
      expect(safeEqual('', 'a')).toBe(false);
    });
  });
});
