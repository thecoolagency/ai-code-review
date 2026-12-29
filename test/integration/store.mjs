// Exercises src/store.ts against a real Postgres, via the compiled ESM output.
import assert from 'node:assert/strict';
import * as store from '../../lib/src/store.js';
import { generateEncryptionKey } from '../../lib/src/crypto-write.js';
import * as storeWrite from '../../lib/src/store-write.js';
import postgres from 'postgres';
import { requireThrowawayDatabase } from './guard.mjs';

if (!process.env.DATABASE_URL || !process.env.ENCRYPTION_KEY) {
  console.log(
    'skipped: set DATABASE_URL (a Postgres with db/migrations applied) and\n' +
    '         ENCRYPTION_KEY (32 random bytes, base64) to run this check.'
  );
  process.exit(0);
}


requireThrowawayDatabase('id 4242');

const ID = 4242;
const KEY = 'sk-live-customer-key-0123456789';
const raw = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const ok = [];

assert.equal(store.isConfigured(), true);

// No row yet.
assert.equal(await store.getSettings(ID), null);
assert.deepEqual(await store.getView(ID), { hasKey: false, maxPatchLength: null, ignore: null });
ok.push('absent installation reads as unconfigured');

// Store a key, then read it back decrypted.
await storeWrite.putApiKey(ID, KEY);
assert.equal((await store.getSettings(ID)).openaiApiKey, KEY);
ok.push('key round-trips through the database');

// What actually landed on disk must not be the key.
const [row] = await raw`SELECT openai_api_key FROM installation_settings WHERE installation_id = ${ID}`;
assert.ok(!row.openai_api_key.includes('customer-key'), 'plaintext key found in the column!');
assert.match(row.openai_api_key, /^v1\./);
ok.push(`column holds an envelope, not plaintext (${row.openai_api_key.slice(0, 11)}...)`);

// getView must not decrypt.
assert.deepEqual(await store.getView(ID), { hasKey: true, maxPatchLength: null, ignore: null });
ok.push('getView reports presence without decrypting');

// A blank key is not a configured key. getView asked the database
// `openai_api_key IS NOT NULL`, which is true of '', while getSettings treats
// blank as unusable — so the settings page said a key was stored and reviews
// said there was none usable. Written directly, because nothing in the app
// can produce a blank key. Raised on PR #6.
await raw`UPDATE installation_settings SET openai_api_key = '' WHERE installation_id = ${ID}`;
assert.deepEqual(
  await store.getView(ID),
  { hasKey: false, maxPatchLength: null, ignore: null },
  'a blank key was reported as configured',
);
await assert.rejects(
  () => store.getSettings(ID),
  'a blank key did not fail to decrypt',
);
ok.push('a blank key is reported as absent, and fails to decrypt');

// Put the real key back for the checks that follow.
await storeWrite.putApiKey(ID, KEY);

// Options upsert must not clobber the key (separate INSERT ... ON CONFLICT).
await store.putOptions(ID, { maxPatchLength: 10000, ignore: 'package-lock.json\naction/index.cjs' });
const withOptions = await store.getSettings(ID);
assert.equal(withOptions.openaiApiKey, KEY, 'saving options wiped the key');
assert.equal(withOptions.maxPatchLength, 10000);
assert.equal(withOptions.ignore, 'package-lock.json\naction/index.cjs');
ok.push('saving options preserves the stored key');

// Replacing the key keeps the options.
await storeWrite.putApiKey(ID, 'sk-rotated-key-9876543210abcdef');
const rotated = await store.getSettings(ID);
assert.equal(rotated.openaiApiKey, 'sk-rotated-key-9876543210abcdef');
assert.equal(rotated.maxPatchLength, 10000, 'rotating the key wiped the options');
ok.push('rotating the key preserves options');

// Removing the key leaves the row and its options.
await store.deleteApiKey(ID);
const removed = await store.getSettings(ID);
assert.equal(removed.openaiApiKey, null);
assert.equal(removed.maxPatchLength, 10000);
ok.push('removing the key keeps the row and options');

// A row encrypted under a different master key must fail loudly, not silently.
await storeWrite.putApiKey(ID, KEY);
const realKey = process.env.ENCRYPTION_KEY;
process.env.ENCRYPTION_KEY = generateEncryptionKey();
await assert.rejects(() => store.getSettings(ID), 'rotated master key did not raise');
process.env.ENCRYPTION_KEY = realKey;
ok.push('a row under a stale master key raises rather than reviewing silently');

// Uninstall purges the row entirely.
await store.forgetInstallation(ID);
assert.equal(await store.getSettings(ID), null);
const [{ count }] = await raw`SELECT count(*)::int FROM installation_settings WHERE installation_id = ${ID}`;
assert.equal(count, 0, 'row survived uninstall');
ok.push('uninstall deletes the row');

// Concurrent first use must build one client, not one per caller. Close
// first so the next call really is a cold start, then fire several at once
// and count what the server sees.
await store.close();
const appName = 'codereview-race-probe';
const before = await raw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`;
await Promise.all(
  Array.from({ length: 8 }, () => store.getSettings(ID).catch(() => null)),
);
const after = await raw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`;
const opened = after[0].n - before[0].n;
assert.ok(
  opened <= 1,
  `concurrent cold start opened ${opened} connections, expected at most 1 (${appName})`,
);
ok.push('concurrent first use opens a single connection');

await raw.end();
await store.close();
console.log(ok.map((line) => `  PASS  ${line}`).join('\n'));
console.log(`\n${ok.length} checks passed against real Postgres`);
