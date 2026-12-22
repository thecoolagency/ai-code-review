/**
 * Check that the committed Action bundle's crypto actually runs.
 *
 * Every other test in this repository imports from src/, so none of them can
 * see what the bundler emitted. That gap hid real corruption: ncc rewrote some
 * of crypto.ts's imports and left others as bare identifiers that are neither
 * declared in the bundle nor Node globals, so encrypt(), safeEqual() and
 * generateEncryptionKey() all threw ReferenceError inside action/index.cjs
 * while 119 green tests said the code was fine. The Action never calls those
 * three, which is the only reason it kept working.
 *
 * The bundle cannot simply be required and poked at: its modules are wrapped
 * in ncc's registry and nothing useful is exported. So this lifts out the
 * concatenated crypto module and runs it. That is coupled to ncc's output
 * format, deliberately: if the markers it keys on ever stop matching, this
 * fails loudly rather than quietly checking nothing.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const bundle = readFileSync(path.join(root, 'action/index.cjs'), 'utf8').split(
  '\n',
);

const MARKER = ';// CONCATENATED MODULE: ./src/crypto.ts';
const start = bundle.findIndex((line) => line.startsWith(MARKER));
assert.notEqual(
  start,
  -1,
  `could not find "${MARKER}" in action/index.cjs.\n` +
    '  The bundler output changed shape, so this check is no longer looking\n' +
    '  at the crypto module. Re-point it before trusting a pass.',
);

const end = bundle.findIndex(
  (line, i) => i > start && line.includes('CONCATENATED MODULE'),
);
assert.notEqual(end, -1, 'no module follows ./src/crypto.ts in the bundle');

const source = bundle.slice(start + 1, end).join('\n');

// The module reaches node:crypto through whichever binding the bundler chose,
// so provide every name it might have emitted. Anything it expects that is not
// provided here and not declared in the slice is exactly the bug being caught.
const load = new Function(
  'external_node_crypto_',
  'nodeCrypto',
  `${source}\nreturn { encrypt, decrypt, installationKey, safeEqual, generateEncryptionKey, hasEncryptionKey };`,
);

const nodeCrypto = await import('node:crypto');
let crypto;
try {
  crypto = load(nodeCrypto, nodeCrypto);
} catch (e) {
  assert.fail(
    `the bundled crypto module does not even evaluate: ${e.message}\n` +
      '  A ReferenceError here means the bundler emitted a name it never bound.',
  );
}

process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');

// Each of these threw ReferenceError in the shipped bundle.
assert.equal(
  Buffer.from(crypto.generateEncryptionKey(), 'base64').length,
  32,
  'generateEncryptionKey did not produce a 32-byte key',
);

const sealed = crypto.encrypt('sk-customer', crypto.installationKey(100));
assert.equal(
  crypto.decrypt(sealed, crypto.installationKey(100)),
  'sk-customer',
  'encrypt/decrypt did not round trip in the bundle',
);

// The row binding has to survive bundling too: without it a key copied into
// another installation's row would decrypt there and bill to the wrong account.
assert.throws(
  () => crypto.decrypt(sealed, crypto.installationKey(200)),
  'a key bound to installation 100 decrypted under 200 in the bundle',
);

assert.ok(crypto.safeEqual('a', 'a'), 'safeEqual rejected equal values');
assert.ok(!crypto.safeEqual('a', 'b'), 'safeEqual accepted unequal values');
assert.ok(crypto.hasEncryptionKey(), 'hasEncryptionKey did not see the key');

console.log('6 bundle checks passed against action/index.cjs');
