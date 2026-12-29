// Drives the real settings routes over HTTP against a stub GitHub and a real
// Postgres, to check the OAuth flow, CSRF guards and the authorization rule.
import assert from 'node:assert/strict';
import http from 'node:http';
import postgres from 'postgres';
import { requireThrowawayDatabase } from './guard.mjs';

const L = '../../lib/api';
const login = (await import(`${L}/auth/login.js`)).default;
const callback = (await import(`${L}/auth/callback.js`)).default;
const settings = (await import(`${L}/settings/index.js`)).default;
const saveKey = (await import(`${L}/settings/key.js`)).default;

if (!process.env.DATABASE_URL || !process.env.ENCRYPTION_KEY) {
  console.log(
    'skipped: set DATABASE_URL (a Postgres with db/migrations applied) and\n' +
    '         ENCRYPTION_KEY (32 random bytes, base64) to run this check.'
  );
  process.exit(0);
}


requireThrowawayDatabase('ids 100 and 200');

const ADMIN_INSTALL = 100;   // org the user owns
const MEMBER_INSTALL = 200;  // org the user is only a member of
const ok = [];
const raw = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });

const listen = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });

// ---- stub GitHub -----------------------------------------------------------
const gh = await listen(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (body, status = 200) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/login/oauth/access_token') return json({ access_token: 'gho_stub' });
  if (url.pathname === '/user') return json({ login: 'octocat', id: 1 });
  if (url.pathname === '/user/installations')
    return json({ installations: [
      { id: ADMIN_INSTALL,  target_type: 'Organization', account: { login: 'acme', id: 7 } },
      { id: MEMBER_INSTALL, target_type: 'Organization', account: { login: 'other', id: 8 } },
    ] });
  // The authenticated-user form: no username in the path, so the answer is
  // always about whoever holds the token.
  if (url.pathname === '/user/memberships/orgs/acme') return json({ role: 'admin', state: 'active' });
  if (url.pathname === '/user/memberships/orgs/other') return json({ role: 'member', state: 'active' });
  return json({}, 404);
});
process.env.GITHUB_API_URL = `http://127.0.0.1:${gh.port}`;
process.env.GITHUB_SERVER_URL = `http://127.0.0.1:${gh.port}`;
process.env.GITHUB_CLIENT_ID = 'Iv1.stub';
process.env.GITHUB_CLIENT_SECRET = 'stub-secret';

// ---- the app ---------------------------------------------------------------
const app = await listen(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  try {
    if (p === '/api/auth/login') return await login(req, res);
    if (p === '/api/auth/callback') return await callback(req, res);
    if (p === '/api/settings') return await settings(req, res);
    if (p === '/api/settings/key') return await saveKey(req, res);
    // Emulates a host that parses the body before the handler runs, the way
    // Vercel's Node.js runtime does for form posts: the stream is drained and
    // the fields arrive on req.body. A handler that only reads the stream sees
    // an empty form here and rejects every submission.
    if (p === '/vercel/api/settings/key') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const parsed = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      req.body = Object.fromEntries(parsed);
      return await saveKey(req, res);
    }
    res.statusCode = 404; res.end();
  } catch (e) { console.error('handler threw', e); res.statusCode = 500; res.end(); }
});
const origin = `http://127.0.0.1:${app.port}`;
process.env.APP_BASE_URL = origin;

// ---- tiny cookie jar -------------------------------------------------------
const jar = new Map();
const absorb = (r) => {
  for (const sc of r.headers.getSetCookie?.() ?? []) {
    const [pair] = sc.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i).trim();
    const value = decodeURIComponent(pair.slice(i + 1));
    if (value === '' || /Max-Age=0/.test(sc)) jar.delete(name); else jar.set(name, value);
  }
  return r;
};
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
const get = (path, init = {}) =>
  fetch(`${origin}${path}`, { ...init, redirect: 'manual', headers: { cookie: cookieHeader(), ...init.headers } }).then(absorb);
const post = (path, form, extraHeaders = {}) =>
  get(path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, ...extraHeaders },
    body: new URLSearchParams(form).toString(),
  });

const storedKey = async (id) => {
  const [row] = await raw`SELECT openai_api_key FROM installation_settings WHERE installation_id = ${id}`;
  return row?.openai_api_key ?? null;
};

// ---- walk the flow ---------------------------------------------------------
let r = await get('/api/settings');
assert.equal(r.status, 200);
assert.match(await r.text(), /Sign in with GitHub/);
ok.push('unauthenticated settings page offers sign-in');

r = await get('/api/auth/login');
assert.equal(r.status, 302);
const authorize = new URL(r.headers.get('location'));
assert.equal(authorize.pathname, '/login/oauth/authorize');
const state = authorize.searchParams.get('state');
assert.ok(state && state.length >= 40, 'state parameter missing or too short');
assert.equal(authorize.searchParams.get('redirect_uri'), `${origin}/api/auth/callback`);
assert.ok(jar.has('cr_oauth_state'), 'state cookie not set');
ok.push('login redirects to GitHub with a state parameter and cookie');

r = await get(`/api/auth/callback?code=abc&state=${encodeURIComponent(state)}tampered`);
assert.equal(r.status, 400);
assert.equal(jar.has('cr_session'), false);
ok.push('callback with a mismatched state is rejected (CSRF)');

// The state cookie is single-use, so sign-in must start again.
r = await get('/api/auth/login');
const state2 = new URL(r.headers.get('location')).searchParams.get('state');
r = await get(`/api/auth/callback?code=abc&state=${encodeURIComponent(state2)}`);
assert.equal(r.status, 302);
assert.equal(r.headers.get('location'), '/api/settings');
assert.ok(jar.has('cr_session'), 'session cookie not set');
assert.equal(jar.has('cr_oauth_state'), false, 'state cookie not cleared');
ok.push('callback with a valid state establishes a session and clears the state cookie');

const page = await (await get('/api/settings')).text();
assert.match(page, /acme/);
assert.ok(!page.includes('>other<'), 'an org the user is not an admin of was offered');
assert.match(page, /No key set/);
ok.push('settings page lists only the org the user administers');

// The forbidden write: a signed-in user posting another installation's id.
r = await post('/api/settings/key', { installation_id: String(MEMBER_INSTALL), api_key: 'sk-attacker-supplied-key-1234', action: 'save' });
assert.equal(r.headers.get('location'), '/api/settings?notice=forbidden');
assert.equal(await storedKey(MEMBER_INSTALL), null, 'key was written for an installation the user does not administer!');
ok.push('saving a key for a non-administered installation is refused');

r = await post('/api/settings/key', { installation_id: String(ADMIN_INSTALL), api_key: 'sk-customer-real-key-abcdef123456', max_patch_length: '10000', ignore: 'package-lock.json\n\naction/index.cjs\n', action: 'save' });
assert.equal(r.headers.get('location'), '/api/settings?notice=saved');
const envelope = await storedKey(ADMIN_INSTALL);
assert.match(envelope, /^v1\./);
assert.ok(!envelope.includes('customer-real-key'), 'plaintext key in the database!');
ok.push('saving a key for an administered installation stores an envelope');

const [row] = await raw`SELECT max_patch_length, ignore_paths FROM installation_settings WHERE installation_id = ${ADMIN_INSTALL}`;
assert.equal(row.max_patch_length, 10000);
assert.equal(row.ignore_paths, 'package-lock.json\naction/index.cjs');
ok.push('blank lines are stripped from the ignore list');

// Clearing the field must store an empty override, not null: null reads as
// "never configured" and brings the deployment-wide IGNORE back.
r = await post('/api/settings/key', { installation_id: String(ADMIN_INSTALL), api_key: '', max_patch_length: '10000', ignore: '', action: 'save' });
assert.equal(r.headers.get('location'), '/api/settings?notice=saved');
const [cleared] = await raw`SELECT ignore_paths FROM installation_settings WHERE installation_id = ${ADMIN_INSTALL}`;
assert.equal(cleared.ignore_paths, '', 'clearing the ignore list did not store an empty override');
ok.push('clearing the ignore list stores an empty override, not null');

const page2 = await (await get('/api/settings')).text();
assert.match(page2, /Key set/);
assert.ok(!page2.includes('customer-real-key'), 'the page echoed the stored key back!');
ok.push('settings page reports the key is set without echoing it');

// Blank key must leave the existing one alone.
r = await post('/api/settings/key', { installation_id: String(ADMIN_INSTALL), api_key: '', max_patch_length: '', ignore: '', action: 'save' });
assert.equal(r.headers.get('location'), '/api/settings?notice=saved');
assert.equal(await storedKey(ADMIN_INSTALL), envelope, 'a blank key field wiped the stored key');
ok.push('submitting a blank key field keeps the existing key');

r = await post('/api/settings/key', { installation_id: String(ADMIN_INSTALL), api_key: 'too-short', action: 'save' });
assert.equal(r.headers.get('location'), '/api/settings?notice=invalid');
assert.equal(await storedKey(ADMIN_INSTALL), envelope, 'an invalid key overwrote the stored one');
ok.push('an implausible key is rejected without overwriting');

r = await post('/api/settings/key', { installation_id: String(ADMIN_INSTALL), api_key: 'sk-cross-site-9876543210abcdef', action: 'save' }, { origin: 'https://evil.example' });
assert.equal(r.status, 403);
assert.equal(await storedKey(ADMIN_INSTALL), envelope, 'a cross-site post was accepted');
// The page has to name both strings, or a mismatch is indistinguishable from
// a broken deployment. Diagnosing one without this meant probing the endpoint
// by hand, because nothing was written to the logs either.
const rejected = await r.text();
assert.match(rejected, /evil\.example/, 'the rejection did not name the stated origin');
assert.ok(rejected.includes(origin), 'the rejection did not name the origin this deployment serves');
ok.push('a cross-site POST is rejected, naming both origins');

r = await post('/api/settings/key', { installation_id: String(ADMIN_INSTALL), action: 'remove' });
assert.equal(r.headers.get('location'), '/api/settings?notice=removed');
assert.equal(await storedKey(ADMIN_INSTALL), null);
ok.push('removing the key clears it');

// Signed out: no session cookie means no write.
jar.delete('cr_session');
r = await post('/api/settings/key', { installation_id: String(ADMIN_INSTALL), api_key: 'sk-no-session-0123456789abcdef', action: 'save' });
assert.equal(r.headers.get('location'), '/api/settings');
assert.equal(await storedKey(ADMIN_INSTALL), null, 'a signed-out request wrote a key');
ok.push('a signed-out POST writes nothing');

r = await get('/api/settings/key');
assert.equal(r.status, 405);
ok.push('GET on the write route is not allowed');

// A host that parsed the body for us must still be able to save a key.
// Sign in again: the signed-out check above dropped the session cookie.
r = await get('/api/auth/login');
const state3 = new URL(r.headers.get('location')).searchParams.get('state');
r = await get(`/api/auth/callback?code=abc&state=${encodeURIComponent(state3)}`);
assert.ok(jar.has('cr_session'), 'could not re-establish a session');

r = await post('/vercel/api/settings/key', {
  installation_id: String(ADMIN_INSTALL),
  api_key: 'sk-parsed-by-the-host-0123456789',
  action: 'save',
});
assert.equal(r.headers.get('location'), '/api/settings?notice=saved');
assert.match(
  (await storedKey(ADMIN_INSTALL)) ?? '',
  /^v1\./,
  'a host-parsed body did not reach the handler',
);
ok.push('a body the host already parsed still saves (Vercel runtime)');

await raw`DELETE FROM installation_settings WHERE installation_id IN (${ADMIN_INSTALL}, ${MEMBER_INSTALL})`;
await raw.end();
gh.server.close(); app.server.close();
console.log(ok.map((l) => `  PASS  ${l}`).join('\n'));
console.log(`\n${ok.length} route checks passed`);
