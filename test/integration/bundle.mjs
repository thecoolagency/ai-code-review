/**
 * Check what the committed Action bundle's crypto actually does.
 *
 * Every other test imports from src/, so none can see what the bundler
 * emitted. ncc does not rewrite all of a module's node:crypto imports: given
 * the old single crypto.ts it bound createDecipheriv through the
 * external-module namespace and left randomBytes, createCipheriv and
 * timingSafeEqual as bare identifiers declared nowhere in the
 * eight-megabyte bundle and not Node globals, so those three threw
 * ReferenceError when called while decrypt worked. Changing the import style
 * made no difference to which names it bound.
 *
 * The fix was to stop shipping them: the write path lives in crypto-write.ts,
 * reached only from the settings routes under api/, and src/bot.ts has no
 * import path to it. This file guards that in two ways — it runs the bundled
 * read path, and it asserts structurally that the write path has not crept
 * back in, since a single new import in bot.ts's graph would bring it back
 * along with the defect.
 *
 * An earlier version of this file injected the missing names into the scope
 * it evaluated, so it passed against a bundle that throws: it proved the
 * module body self-consistent and nothing about whether the bundle binds what
 * it dereferences. It now supplies only __nccwpck_require__, the bundler's own
 * module registry, and includes the bundle's EXTERNAL MODULE lines so the
 * binding under test is the one ncc emitted.
 */
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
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

const marker = (name) => {
  const at = lines.findIndex((line) =>
    line.startsWith(`;// CONCATENATED MODULE: ./src/${name}`),
  );
  assert.notEqual(
    at,
    -1,
    `could not find ./src/${name} in action/index.cjs.\n` +
      '  The bundle changed shape, so this is no longer looking at the crypto\n' +
      '  modules. Re-point it before trusting a pass.',
  );
  return at;
};

const coreAt = marker('crypto-core.ts');
const readAt = marker('crypto.ts');

// --- Every chunk the bundle can load has to be committed beside it ---------
//
// The driver is a dynamic import, so ncc splits it into its own chunk that
// index.cjs requires by name at runtime. action.yml runs action/index.cjs
// straight from the repository checkout, so the chunk ships only because it
// is committed; a build that emitted a new one without it being added would
// fail at runtime with "Cannot find module", and only on the paths that touch
// the database. Raised by a reviewer on PR #6, who could not tell from the
// bundle alone whether the chunk was published.
const chunks = [
  ...new Set(
    [
      ...readFileSync(path.join(root, 'action/index.cjs'), 'utf8').matchAll(
        /__nccwpck_require__\.e\(\s*(?:\/\*[^*]*\*\/\s*)?(\d+)\s*\)/g,
      ),
    ].map((m) => m[1]),
  ),
];

for (const id of chunks) {
  const file = `action/${id}.index.cjs.js`;
  assert.ok(
    existsSync(path.join(root, file)),
    `the bundle loads chunk ${id} but ${file} is missing.\n` +
      '  Commit it alongside action/index.cjs: the Action runs from the\n' +
      '  repository checkout, so an uncommitted chunk is simply absent at\n' +
      '  runtime and every database-backed path throws Cannot find module.',
  );
}

// --- The write path must not be in the Action's bundle at all --------------
//
// This is the assertion that keeps the split honest. The read path working
// says nothing about whether the write path came back: it would come back
// working-looking too, right up until something called it.
for (const absent of ['crypto-write.ts', 'store-write.ts']) {
  assert.equal(
    lines.findIndex((line) =>
      line.startsWith(`;// CONCATENATED MODULE: ./src/${absent}`),
    ),
    -1,
    `./src/${absent} is in the Action bundle.\n` +
      '  Something in src/bot.ts\u2019s import graph now reaches the write path.\n' +
      '  ncc leaves randomBytes, createCipheriv and timingSafeEqual unbound,\n' +
      '  so those functions throw ReferenceError once bundled. Move the new\n' +
      '  call out of the bot\u2019s graph rather than relaxing this check.',
  );
}

// Guard the symptom as well as the cause: a future bundler might inline the
// module without emitting its marker comment.
const end = lines.findIndex(
  (line, i) => i > readAt && line.includes('CONCATENATED MODULE'),
);
const cryptoRegion = lines.slice(coreAt, end === -1 ? lines.length : end);
const strayCipherCall = cryptoRegion.find(
  (line) =>
    /\b(randomBytes|createCipheriv|timingSafeEqual)\b/.test(line) &&
    !line.trimStart().startsWith('*'),
);
assert.equal(
  strayCipherCall,
  undefined,
  `the bundled crypto modules call a write-path function:\n  ${strayCipherCall}\n` +
    '  Only createDecipheriv is safe here; see the comment at the top.',
);

// --- The read path must actually run ---------------------------------------
//
// Walk back over the EXTERNAL MODULE declarations above the first module.
// These carry the bindings the bodies dereference; evaluating without them is
// what made the first version of this check vacuous.
let start = coreAt;
while (
  start > 0 &&
  (lines[start - 1].trim() === '' ||
    /^\/\/ EXTERNAL MODULE:/.test(lines[start - 1]) ||
    /^var \w+ = __nccwpck_require__\(\d+\);$/.test(lines[start - 1]))
) {
  start -= 1;
}
assert.ok(
  start < coreAt,
  'no EXTERNAL MODULE declarations precede the crypto modules; the binding\n' +
    '  this check exists to exercise would be supplied by the harness instead',
);

// The preamble's bindings, then both crypto modules, minus the marker
// comments, which are not valid statements on their own.
const body = [...lines.slice(start, coreAt), ...cryptoRegion]
  .filter((line) => !line.startsWith(';// CONCATENATED MODULE:'))
  .join('\n');

// Resolve only what the bundle legitimately gets from outside: its own module
// registry. Every other name the bodies use has to come from the slice.
const registry = (id) => {
  const at = lines.findIndex((line) => line.trim() === `/***/ ${id}:`);
  assert.notEqual(at, -1, `module ${id} is not in the bundle`);
  const declared = lines.slice(at, at + 6).join('\n');
  const required = declared.match(/module\.exports = require\("([^"]+)"\)/);
  assert.ok(
    required,
    `module ${id} is not a plain re-export of a Node builtin:\n${declared}`,
  );
  return require(required[1]);
};

let crypto;
try {
  crypto = new Function(
    '__nccwpck_require__',
    `${body}\nreturn { decrypt, installationKey, hasEncryptionKey };`,
  )(registry);
} catch (e) {
  assert.fail(
    `the bundled crypto modules do not evaluate: ${e.message}\n` +
      '  A ReferenceError names something ncc emitted but never bound.',
  );
}

process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');

// Sealed with Node's own crypto, because the bundle deliberately cannot
// encrypt. That asymmetry is the point of the split.
const seal = (plaintext, context) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    'aes-256-gcm',
    Buffer.from(process.env.ENCRYPTION_KEY, 'base64'),
    iv,
  );
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const out = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    out.toString('base64url'),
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

console.log(
  `bundle checks passed: action/index.cjs decrypts, enforces row binding, ` +
    `contains no write path, and ships every chunk it loads ` +
    `(${chunks.length || 'none'})`,
);
