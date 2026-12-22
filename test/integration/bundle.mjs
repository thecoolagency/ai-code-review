/**
 * Check what the committed Action bundle's crypto actually does.
 *
 * Every other test imports from src/, so none can see what the bundler
 * emitted. ncc does not rewrite all of crypto.ts's node:crypto imports: it
 * binds createDecipheriv through its namespace and leaves randomBytes,
 * createCipheriv and timingSafeEqual as bare identifiers that are declared
 * nowhere in the eight-megabyte bundle and are not Node globals. So decrypt()
 * works and encrypt(), generateEncryptionKey() and safeEqual() throw
 * ReferenceError. Only decrypt is reachable from the Action, which is the sole
 * reason this has never broken anything.
 *
 * The first version of this file injected the missing names into the scope it
 * evaluated, so it passed against a bundle that throws — it proved the module
 * body self-consistent and nothing about whether the bundle binds what it
 * dereferences. It now supplies only __nccwpck_require__, the bundler's own
 * module registry, and includes the bundle's EXTERNAL MODULE lines so the
 * binding under test is the one ncc emitted.
 *
 * The three broken functions are asserted to throw, not skipped. If a bundler
 * change fixes them these assertions fail, which is the correct prompt to
 * delete them and assert success instead.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const lines = readFileSync(path.join(root, 'action/index.cjs'), 'utf8').split(
  '\n',
);

const MARKER = ';// CONCATENATED MODULE: ./src/crypto.ts';
const marker = lines.findIndex((line) => line.startsWith(MARKER));
assert.notEqual(
  marker,
  -1,
  `could not find "${MARKER}" in action/index.cjs.\n` +
    '  The bundler output changed shape, so this is no longer looking at the\n' +
    '  crypto module. Re-point it before trusting a pass.',
);

// Walk back over the EXTERNAL MODULE declarations immediately above the
// module. These carry the bindings its body dereferences; evaluating the body
// without them is what made the first version of this check vacuous.
let start = marker;
while (
  start > 0 &&
  (lines[start - 1].trim() === '' ||
    /^\/\/ EXTERNAL MODULE:/.test(lines[start - 1]) ||
    /^var \w+ = __nccwpck_require__\(\d+\);$/.test(lines[start - 1]))
) {
  start -= 1;
}
assert.ok(
  start < marker,
  'no EXTERNAL MODULE declarations precede the crypto module; the binding this\n' +
    '  check exists to exercise would be supplied by the harness instead',
);

const end = lines.findIndex(
  (line, i) => i > marker && line.includes('CONCATENATED MODULE'),
);
assert.notEqual(end, -1, 'no module follows ./src/crypto.ts in the bundle');

const source = lines
  .slice(start, end)
  .filter((line) => !line.startsWith(MARKER))
  .join('\n');

// Resolve only what the bundle legitimately gets from outside: its own module
// registry. Every other name the body uses has to come from the slice itself.
const registry = (id) => {
  const at = lines.findIndex((line) => line.trim() === `/***/ ${id}:`);
  assert.notEqual(at, -1, `module ${id} is not in the bundle`);
  const body = lines.slice(at, at + 6).join('\n');
  const required = body.match(/module\.exports = require\("([^"]+)"\)/);
  assert.ok(
    required,
    `module ${id} is not a plain re-export of a Node builtin:\n${body}`,
  );
  return require(required[1]);
};

const load = new Function(
  '__nccwpck_require__',
  'require',
  `${source}\nreturn { encrypt, decrypt, installationKey, safeEqual, generateEncryptionKey, hasEncryptionKey };`,
);

let crypto;
try {
  crypto = load(registry, require);
} catch (e) {
  assert.fail(
    `the bundled crypto module does not evaluate: ${e.message}\n` +
      '  A ReferenceError names something ncc emitted but never bound.',
  );
}

process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');

// decrypt is the one path the Action reaches, so it is the one that must work.
// Sealed with Node's own crypto, because the bundle cannot encrypt.
const { createCipheriv } = await import('node:crypto');
const seal = (plaintext, context) => {
  const iv = randomBytes(12);
  const key = Buffer.from(process.env.ENCRYPTION_KEY, 'base64');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const body = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    body.toString('base64url'),
  ].join('.');
};

const context = crypto.installationKey(100);
assert.equal(
  crypto.decrypt(seal('sk-customer', context), context),
  'sk-customer',
  'the bundled decrypt could not read a key sealed with the same master key',
);

// The row binding has to survive bundling: without it a key copied into
// another installation's row would decrypt and bill to the wrong account.
assert.throws(
  () =>
    crypto.decrypt(seal('sk-customer', context), crypto.installationKey(200)),
  'a key bound to installation 100 decrypted under 200 in the bundle',
);

assert.ok(crypto.hasEncryptionKey(), 'hasEncryptionKey did not see the key');

// Known broken, and unreachable from the Action. Asserted rather than ignored
// so the defect is recorded in something that runs, and so a bundler fix
// reports itself as a failure here instead of going unnoticed.
for (const name of ['encrypt', 'generateEncryptionKey', 'safeEqual']) {
  assert.throws(
    () =>
      name === 'encrypt'
        ? crypto.encrypt('sk', context)
        : name === 'safeEqual'
          ? crypto.safeEqual('a', 'a')
          : crypto.generateEncryptionKey(),
    /is not defined/,
    `${name} no longer throws in the bundle. If ncc now binds its imports, ` +
      'drop it from this list and assert that it works.',
  );
}

console.log(
  '5 bundle checks passed: decrypt works; encrypt, generateEncryptionKey and ' +
    'safeEqual throw as recorded',
);
