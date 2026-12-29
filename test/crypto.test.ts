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

    /**
     * Buffer.from(x, 'base64') drops characters outside the alphabet instead
     * of throwing, so a key with a stray character in it used to decode to a
     * different key of the right length and be accepted. Only the alphabet
     * check makes that loud.
     */
    test('rejects a key with characters outside the base64 alphabet', () => {
      const valid = generateEncryptionKey();
      process.env.ENCRYPTION_KEY = valid.slice(0, 20) + '!!' + valid.slice(20);

      // Still 32 bytes once the junk is dropped, so the length check passes
      // and this is the only thing standing between the operator and a
      // silently wrong key.
      expect(Buffer.from(process.env.ENCRYPTION_KEY, 'base64')).toHaveLength(
        32,
      );
      expect(() => encrypt('x', CTX)).toThrow(/outside the alphabet/);
      expect(hasEncryptionKey()).toBe(false);
    });

    test.each([
      ['url-safe alphabet', (raw: Buffer) => raw.toString('base64url')],
      [
        'no padding',
        (raw: Buffer) => raw.toString('base64').replace(/=+$/, ''),
      ],
      ['trailing newline', (raw: Buffer) => `${raw.toString('base64')}\n`],
    ])('accepts a valid key written with %s', (_name, encode) => {
      // An operator may paste any of these and all decode to the same bytes;
      // rejecting them would be a false alarm.
      const raw = Buffer.from(generateEncryptionKey(), 'base64');
      process.env.ENCRYPTION_KEY = encode(raw);

      expect(hasEncryptionKey()).toBe(true);
      expect(decrypt(encrypt('sk-variant', CTX), CTX)).toBe('sk-variant');
    });

    /**
     * The limit of what validation can do, recorded so nobody reads the checks
     * above as a guarantee: a typo that is itself valid base64 of the right
     * length is a legitimate key, just not the intended one. It is accepted,
     * and shows up as every stored row failing to decrypt.
     */
    test('cannot detect a typo that is itself a valid key', () => {
      const valid = generateEncryptionKey();
      const typo =
        valid.slice(0, 10) + (valid[10] === 'A' ? 'B' : 'A') + valid.slice(11);

      process.env.ENCRYPTION_KEY = typo;
      expect(hasEncryptionKey()).toBe(true);

      const sealed = encrypt('sk-customer', CTX);

      // The damage surfaces here instead: the real key cannot read what the
      // typo'd one wrote.
      process.env.ENCRYPTION_KEY = valid;
      expect(() => decrypt(sealed, CTX)).toThrow();
    });
  });

  /**
   * Node accepts an 11-byte IV and an 8-byte auth tag for AES-256-GCM without
   * complaint, and base64url decoding drops bad characters rather than
   * throwing, so a mangled field used to reach the cipher as a short buffer
   * and fail confusingly at final(). A truncated tag also weakens the
   * authentication the whole scheme rests on. Raised by a reviewer on PR #6.
   */
  describe('malformed envelopes', () => {
    const parts = () => encrypt('sk-customer', CTX).split('.');

    test('rejects a short IV', () => {
      const [v, iv, tag, body] = parts();
      const short = Buffer.from(iv, 'base64url').subarray(0, 11);

      expect(() =>
        decrypt([v, short.toString('base64url'), tag, body].join('.'), CTX),
      ).toThrow(/11-byte IV, expected 12/);
    });

    test('rejects a truncated authentication tag', () => {
      const [v, iv, tag, body] = parts();
      const short = Buffer.from(tag, 'base64url').subarray(0, 8);

      expect(() =>
        decrypt([v, iv, short.toString('base64url'), body].join('.'), CTX),
      ).toThrow(/8-byte authentication tag, expected 16/);
    });

    test('rejects an envelope with no ciphertext', () => {
      const [v, iv, tag] = parts();

      expect(() => decrypt([v, iv, tag, ''].join('.'), CTX)).toThrow(
        /carries no ciphertext/,
      );
    });

    test('still rejects an unknown version', () => {
      const [, iv, tag, body] = parts();

      expect(() => decrypt(['v2', iv, tag, body].join('.'), CTX)).toThrow(
        /not a recognised envelope/,
      );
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

  /**
   * AES-GCM is safe only while a given IV is never reused under the same key:
   * two envelopes sharing one IV leak the XOR of their plaintexts and, worse,
   * expose the authentication subkey. randomBytes(12) per envelope is what
   * provides this, and nothing was checking it. Raised on PR #6.
   */
  describe('IV uniqueness', () => {
    test('every envelope gets its own IV', () => {
      const ivs = new Set<string>();

      for (let i = 0; i < 200; i += 1) {
        // Same plaintext and same context every time, so the IV is the only
        // thing that can differ.
        ivs.add(encrypt('sk-same-every-time', CTX).split('.')[1]);
      }

      expect(ivs.size).toBe(200);
    });

    test('the same plaintext never produces the same envelope twice', () => {
      expect(encrypt('sk-same', CTX)).not.toBe(encrypt('sk-same', CTX));
    });
  });

  /**
   * The AAD is what binds a row to its installation, so a context built from a
   * nonsense id would quietly weaken that binding rather than fail. Raised on
   * PR #6.
   */
  describe('the installation id behind the AAD', () => {
    test.each([
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['a fraction', 1.5],
      ['zero', 0],
      ['a negative id', -1],
      ['past the safe integer range', 2 ** 53],
    ])('%s is refused', (_name, id) => {
      expect(() => installationKey(id)).toThrow(/positive whole number/);
    });

    test('a real installation id is accepted', () => {
      expect(installationKey(179790865722137)).toBe(
        'installation:179790865722137:openai_api_key',
      );
    });
  });
});
