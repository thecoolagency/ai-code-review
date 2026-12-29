#!/usr/bin/env node
/**
 * Preflight check for a deployment of the App.
 *
 * Answers one question: if a customer signed in right now and tried to save a
 * key, would it work? The static half is the same check the App logs at
 * startup (src/config-check.ts). The live half is what that cannot know —
 * whether the database is reachable and migrated, whether ENCRYPTION_KEY
 * actually round-trips, and whether the App's permissions on GitHub include
 * the one the settings page needs.
 *
 * Reads configuration and the App's own GitHub metadata. Writes nothing, to
 * the database or to GitHub.
 *
 *   npm run doctor
 *
 * Exits non-zero if anything is wrong, so it can gate a deploy.
 */
import {
  createSign,
  createDecipheriv,
  createCipheriv,
  randomBytes,
} from 'node:crypto';

let configProblems;

try {
  ({ configProblems } = await import('../lib/src/config-check.js'));
} catch (e) {
  if (e.code === 'ERR_MODULE_NOT_FOUND') {
    console.error(
      'The TypeScript has not been compiled, so there is nothing to check ' +
        'against.\nRun: npm run doctor   (which compiles first), or: npx tsc',
    );
    process.exit(1);
  }

  throw e;
}

const RESET = '\u001b[0m';
const paint = (code, text) =>
  process.stdout.isTTY ? `\u001b[${code}m${text}${RESET}` : text;

const results = [];
const record = (level, title, detail) => {
  results.push({ level, title, detail });

  const mark =
    level === 'ok'
      ? paint(32, '  ok  ')
      : level === 'warning'
        ? paint(33, ' warn ')
        : level === 'skip'
          ? paint(90, ' skip ')
          : paint(31, ' FAIL ');

  console.log(`${mark} ${title}`);

  if (detail) {
    for (const line of String(detail).split('\n')) {
      console.log(`       ${paint(90, line)}`);
    }
  }
};

// ---- static: the same checks the App logs at startup ----------------------

console.log('\nConfiguration');

const problems = configProblems(process.env);

for (const problem of problems) {
  record(
    problem.level === 'error' ? 'fail' : 'warning',
    problem.variable,
    problem.message,
  );
}

if (problems.length === 0) {
  record('ok', 'variables are set coherently');
}

const required = [
  'DATABASE_URL',
  'ENCRYPTION_KEY',
  'GITHUB_CLIENT_ID',
  'GITHUB_CLIENT_SECRET',
  'APP_BASE_URL',
];

const missing = required.filter((name) => !process.env[name]?.trim());

if (missing.length === required.length) {
  console.log(
    `\n${paint(33, 'Nothing is configured.')} This is the check to run ` +
      'against a deployment,\nwith its variables in the environment. For a ' +
      'local run, put them in .env\nand use: node -r dotenv/config ' +
      'scripts/doctor.mjs\n',
  );
  process.exit(1);
}

// Without a store there is no settings page to store anything in, so the
// question this script asks — can a customer save a key? — has the answer no,
// whatever else is set. Reported as a failure rather than inferred from the
// absence of other failures: the first version of this script printed "Ready:
// a customer can sign in and store a key" in exactly this case, which is the
// kind of false pass it exists to prevent.
if (!process.env.DATABASE_URL?.trim()) {
  record(
    'fail',
    'no settings store',
    'DATABASE_URL is not set, so there is no settings page and no customer ' +
      'can\nstore a key. That is correct for the GitHub Action and for a ' +
      'single-tenant\ndeployment serving one shared OPENAI_API_KEY — but ' +
      'such a deployment is not\nwhat this check is for, and the rest of ' +
      'what follows is checked in isolation.',
  );
}

// ---- live: does the encryption key actually work? -------------------------

console.log('\nEncryption');

if (!process.env.ENCRYPTION_KEY?.trim()) {
  record('skip', 'key round-trip', 'ENCRYPTION_KEY is not set.');
} else {
  try {
    // Deliberately not imported from src: this is an independent
    // implementation of the same envelope, so a round-trip proving the key
    // works cannot be satisfied by a bug shared with the code under test.
    const key = Buffer.from(process.env.ENCRYPTION_KEY.trim(), 'base64');
    const iv = randomBytes(12);
    const context = 'doctor';

    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const body = Buffer.concat([
      cipher.update('sk-preflight', 'utf8'),
      cipher.final(),
    ]);

    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(cipher.getAuthTag());

    const out = Buffer.concat([
      decipher.update(body),
      decipher.final(),
    ]).toString('utf8');

    if (out !== 'sk-preflight') {
      throw new Error('round-trip produced different plaintext');
    }

    record('ok', 'key encrypts and decrypts', `${key.length} bytes`);
  } catch (e) {
    record('fail', 'key round-trip', e.message);
  }
}

// ---- live: database --------------------------------------------------------

console.log('\nDatabase');

if (!process.env.DATABASE_URL?.trim()) {
  record('skip', 'connection', 'DATABASE_URL is not set.');
} else {
  const { default: postgres } = await import('postgres');
  const sql = postgres(process.env.DATABASE_URL, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 10,
    prepare: false,
    onnotice: () => {},
  });

  try {
    const [{ version }] = await sql`SELECT version()`;
    record('ok', 'reachable', version.split(',')[0]);

    const columns = await sql`
      SELECT column_name, data_type
        FROM information_schema.columns
       WHERE table_name = 'installation_settings'
    `;

    if (columns.length === 0) {
      record(
        'fail',
        'installation_settings table',
        "The table does not exist. Apply the migration over the provider's\n" +
          'DIRECT (session-mode) connection string, not the pooled one:\n' +
          '  psql "$DIRECT_DATABASE_URL" -f db/migrations/001_installation_settings.sql',
      );
    } else {
      const found = new Set(columns.map((c) => c.column_name));
      const want = [
        'installation_id',
        'openai_api_key',
        'max_patch_length',
        'ignore_paths',
        'created_at',
        'updated_at',
      ];
      const absent = want.filter((name) => !found.has(name));

      if (absent.length > 0) {
        record(
          'fail',
          'installation_settings columns',
          `missing: ${absent.join(', ')} — the schema is older than this build`,
        );
      } else {
        const idType = columns.find(
          (c) => c.column_name === 'installation_id',
        ).data_type;

        // GitHub installation ids outgrow INTEGER. A table created from an
        // older copy of the migration would store them as integer and start
        // rejecting new installations once ids pass 2^31.
        if (idType !== 'bigint') {
          record(
            'fail',
            'installation_id type',
            `is ${idType}, expected bigint — GitHub installation ids outgrow integer`,
          );
        } else {
          record(
            'ok',
            'installation_settings table',
            `${want.length} columns, installation_id is bigint`,
          );
        }
      }

      const [{ count }] = await sql`
        SELECT count(*)::int AS count FROM installation_settings
      `;
      const [{ keyed }] = await sql`
        SELECT count(*)::int AS keyed
          FROM installation_settings
         WHERE openai_api_key IS NOT NULL
      `;
      record(
        'ok',
        'stored rows',
        `${count} installation(s), ${keyed} with a key set`,
      );
    }
  } catch (e) {
    record(
      'fail',
      'connection',
      `${e.message}\nIf this is a pooled connection string, check the host and ` +
        'that the\ndatabase is not paused.',
    );
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}

// ---- live: the App's own permissions on GitHub ------------------------------

console.log('\nGitHub App');

// The App supports GitHub Enterprise Server through GITHUB_API_URL (see
// src/github-auth.ts and the variable table in the README). Resolving it the
// same way here, so this does not quietly check github.com while the App
// talks to an Enterprise instance.
const apiBase = (process.env.GITHUB_API_URL || 'https://api.github.com')
  .trim()
  .replace(/\/$/, '');

const appId = process.env.APP_ID?.trim();
const privateKey = process.env.PRIVATE_KEY?.trim();

if (!appId || !privateKey) {
  record(
    'skip',
    'permissions',
    'APP_ID and PRIVATE_KEY are not both set, so the App cannot identify\n' +
      "itself to GitHub. These are Probot's own credentials.",
  );
} else {
  try {
    // A short App JWT, signed with the App's private key. Minted here rather
    // than with an SDK so this script stays readable and has no extra
    // dependency; it is the documented RS256 JWT with iss and a <=10 minute
    // expiry.
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o) =>
      Buffer.from(JSON.stringify(o))
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
      // iat is backdated for clock skew, as GitHub recommends. exp is nine
      // minutes out, not ten: the documented ceiling is ten, and a lifetime
      // sitting exactly on a limit is the kind of thing an implementation
      // rejects with a strict comparison.
      iat: now - 60,
      exp: now + 480,
      iss: appId,
    })}`;

    const signer = createSign('RSA-SHA256');
    signer.update(unsigned);
    const signature = signer
      .sign(privateKey.replace(/\\n/g, '\n'), 'base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    const res = await fetch(`${apiBase}/app`, {
      headers: {
        authorization: `Bearer ${unsigned}.${signature}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'codereview-ai-tca-doctor',
      },
    });

    if (!res.ok) {
      record(
        'fail',
        'identify to GitHub',
        `GET /app returned ${res.status}. Check APP_ID and PRIVATE_KEY.`,
      );
    } else {
      const app = await res.json();
      record(
        'ok',
        'identified',
        `${app.slug} (app id ${app.id}) on ${apiBase}`,
      );

      const perms = app.permissions ?? {};
      const events = app.events ?? [];

      const want = {
        pull_requests: ['write'],
        contents: ['read', 'write'],
        metadata: ['read', 'write'],
      };

      for (const [name, accepted] of Object.entries(want)) {
        if (accepted.includes(perms[name])) {
          record('ok', `permission ${name}`, perms[name]);
        } else {
          record(
            'fail',
            `permission ${name}`,
            `is ${perms[name] ?? 'not granted'}, needs one of: ${accepted.join(', ')}`,
          );
        }
      }

      // The settings page, not the review path, needs this one: before
      // storing a key for an organization the App asks GitHub whether the
      // signed-in user administers it, and that endpoint requires Members
      // (read). Without it every organization installation looks
      // unadministered and nobody can configure a key for one.
      if (perms.members === 'read' || perms.members === 'write') {
        record('ok', 'permission members', perms.members);
      } else {
        record(
          'fail',
          'permission members',
          'not granted. The settings page cannot tell an organization owner\n' +
            'from a member without it, so no organization can store a key.\n' +
            'Add it on the App settings page, then approve it on each\n' +
            'existing installation — GitHub does not apply a new permission\n' +
            'to installations that have not accepted it.',
        );
      }

      if (events.includes('pull_request')) {
        record('ok', 'subscribed to pull_request');
      } else {
        record(
          'fail',
          'pull_request event',
          `not subscribed, so no review will ever fire. Subscribed: ${
            events.length ? events.join(', ') : 'nothing'
          }`,
        );
      }

      // installation is delivered to every App and cannot be subscribed to,
      // so its absence from `events` is expected and not a problem.
      record(
        'ok',
        'uninstall handling',
        'the installation event is delivered to every App and needs no subscription',
      );

      const installs = await fetch(
        `${apiBase}/app/installations?per_page=100`,
        {
          headers: {
            authorization: `Bearer ${unsigned}.${signature}`,
            accept: 'application/vnd.github+json',
            'user-agent': 'codereview-ai-tca-doctor',
          },
        },
      );

      if (installs.ok) {
        const list = await installs.json();
        const pending = list.filter(
          (i) =>
            i.permissions?.members !== 'read' &&
            i.permissions?.members !== 'write',
        );

        if (list.length === 0) {
          record('ok', 'installations', 'none yet');
        } else if (pending.length > 0) {
          record(
            'fail',
            'installations needing approval',
            `${pending.length} of ${list.length} have not accepted the members ` +
              'permission:\n' +
              pending
                .map((i) => `  ${i.account?.login ?? i.id} (${i.target_type})`)
                .join('\n') +
              '\nEach has to approve it before anyone there can save a key.',
          );
        } else {
          record(
            'ok',
            'installations',
            `${list.length}, all with the members permission`,
          );
        }
      }
    }
  } catch (e) {
    record('fail', 'identify to GitHub', e.message);
  }
}

// ---- what the operator still has to check by hand ---------------------------

if (process.env.APP_BASE_URL?.trim()) {
  const base = process.env.APP_BASE_URL.trim().replace(/\/$/, '');

  console.log(
    `\n${paint(90, 'Not checkable from here — GitHub does not expose these over the API:')}\n` +
      `  Callback URL on the App must include ${base}/api/auth/callback\n` +
      `  Webhook URL on the App must be      ${base}/api/github/webhooks`,
  );
}

// ---- verdict ----------------------------------------------------------------

const failed = results.filter((r) => r.level === 'fail');
const warned = results.filter((r) => r.level === 'warning');

console.log('');

if (failed.length > 0) {
  console.log(
    paint(
      31,
      `${failed.length} problem(s) would stop a customer saving a key.`,
    ),
  );
  process.exit(1);
}

console.log(
  paint(
    32,
    'Ready: a customer can sign in and store a key' +
      (warned.length ? `, with ${warned.length} warning(s).` : '.'),
  ),
);
