import {
  decrypt,
  EncryptionKeyError,
  hasEncryptionKey,
  installationKey,
  SESSION,
} from '../src/crypto';
import { encrypt, generateEncryptionKey, safeEqual } from '../src/crypto-write';
import { tamperField } from './tamper';

const KEY = 'K'.repeat(43) + '='; // 32 bytes once base64-decoded
const OTHER_KEY = 'Z'.repeat(43) + '=';

/** A stand-in context for the tests that only care about round-tripping. */
const CTX = installationKey(1);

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

    expect(decrypt(encrypt(secret, CTX), CTX)).toBe(secret);
  });

  test('produces a different envelope each time', () => {
    // A fresh IV per encryption, so two rows holding the same key do not
    // look the same in the database.
    expect(encrypt('same-input', CTX)).not.toBe(encrypt('same-input', CTX));
  });

  test('never embeds the plaintext in the envelope', () => {
    expect(encrypt('sk-sentinel-value', CTX)).not.toContain('sentinel');
  });

  test('rejects an envelope encrypted under a different key', () => {
    const envelope = encrypt('sk-secret', CTX);
    process.env.ENCRYPTION_KEY = OTHER_KEY;

    expect(() => decrypt(envelope, CTX)).toThrow();
  });

  test('refuses a key moved into another installation\u2019s row', () => {
    // The point of binding each envelope to its row. Authentication alone
    // only proves the master key produced this ciphertext, which is just as
    // true of a row copied wholesale from another installation. Unbound, the
    // copy would decrypt here and this installation would bill its reviews to
    // the first customer's account.
    const stored = encrypt('sk-customer-a', installationKey(100));

    expect(decrypt(stored, installationKey(100))).toBe('sk-customer-a');
    expect(() => decrypt(stored, installationKey(200))).toThrow();
  });

  test('refuses a session envelope presented as a stored key', () => {
    // Distinct contexts also keep the two kinds of envelope apart, so a
    // session cookie cannot be written into a key column and read back as
    // that installation's API key.
    const session = encrypt('{"token":"gho_x"}', SESSION);

    expect(() => decrypt(session, installationKey(100))).toThrow();
  });

  test('rejects a tampered ciphertext rather than returning garbage', () => {
    const [version, iv, tag, ciphertext] = encrypt(
      'sk-a-long-enough-secret-to-tamper-with',
      CTX,
    ).split('.');

    expect(() =>
      decrypt([version, iv, tag, tamperField(ciphertext)].join('.'), CTX),
    ).toThrow();
  });

  test('rejects a tampered auth tag', () => {
    const [version, iv, tag, ciphertext] = encrypt('sk-secret', CTX).split('.');

    expect(() =>
      decrypt([version, iv, tamperField(tag), ciphertext].join('.'), CTX),
    ).toThrow();
  });

  test('rejects a tampered IV', () => {
    const [version, iv, tag, ciphertext] = encrypt('sk-secret', CTX).split('.');

    expect(() =>
      decrypt([version, tamperField(iv), tag, ciphertext].join('.'), CTX),
    ).toThrow();
  });

  test('rejects a malformed envelope', () => {
    expect(() => decrypt('not-an-envelope', CTX)).toThrow(
      /recognised envelope/,
    );
    expect(() => decrypt('v2.a.b.c', CTX)).toThrow(/recognised envelope/);
  });

  describe('master key validation', () => {
    test('requires the key to be set', () => {
      delete process.env.ENCRYPTION_KEY;

      expect(() => encrypt('x', CTX)).toThrow(EncryptionKeyError);
      expect(hasEncryptionKey()).toBe(false);
    });

    test('requires 32 bytes', () => {
      process.env.ENCRYPTION_KEY = Buffer.from('too short').toString('base64');

      expect(() => encrypt('x', CTX)).toThrow(/must decode to 32 bytes/);
      expect(hasEncryptionKey()).toBe(false);
    });

    test('accepts a generated key', () => {
      process.env.ENCRYPTION_KEY = generateEncryptionKey();

      expect(hasEncryptionKey()).toBe(true);
      expect(decrypt(encrypt('sk-generated', CTX), CTX)).toBe('sk-generated');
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
