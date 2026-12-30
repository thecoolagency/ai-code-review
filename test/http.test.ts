import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';

import {
  baseUrl,
  configuredOrigin,
  readForm,
  sendHtml,
} from '../src/http';

/** A request whose body is still in the stream, as on a plain Node server. */
const streamed = (body: string): IncomingMessage =>
  Readable.from([Buffer.from(body, 'utf8')]) as unknown as IncomingMessage;

/**
 * A request a host already parsed: the stream is exhausted and the fields are
 * on `req.body`. This is what Vercel's Node.js runtime hands a function for
 * `application/x-www-form-urlencoded`.
 */
const preparsed = (body: unknown): IncomingMessage => {
  const req = Readable.from([]) as unknown as IncomingMessage;
  (req as IncomingMessage & { body?: unknown }).body = body;

  return req;
};

describe('readForm', () => {
  test('reads a body that is still in the stream', async () => {
    await expect(
      readForm(streamed('installation_id=42&api_key=sk-secret')),
    ).resolves.toEqual({ installation_id: '42', api_key: 'sk-secret' });
  });

  test('uses a body the host already parsed into fields', async () => {
    // Without this, the exhausted stream yields nothing and every submission
    // on Vercel looks empty — the request is rejected as "Missing
    // installation" however well-formed it was.
    await expect(
      readForm(preparsed({ installation_id: '42', api_key: 'sk-secret' })),
    ).resolves.toEqual({ installation_id: '42', api_key: 'sk-secret' });
  });

  test('decodes a body handed over as raw text', async () => {
    await expect(
      readForm(preparsed('installation_id=42&action=remove')),
    ).resolves.toEqual({ installation_id: '42', action: 'remove' });
  });

  test('decodes a body handed over as bytes', async () => {
    await expect(
      readForm(preparsed(Buffer.from('installation_id=42', 'utf8'))),
    ).resolves.toEqual({ installation_id: '42' });
  });

  test('coerces numeric fields a JSON parser produced', async () => {
    await expect(readForm(preparsed({ installation_id: 42 }))).resolves.toEqual(
      { installation_id: '42' },
    );
  });

  test('drops fields that are not single values', async () => {
    // An array would otherwise stringify into something that looks like an id.
    await expect(
      readForm(preparsed({ installation_id: ['42', '43'] })),
    ).resolves.toEqual({});
  });

  test('drops a repeated field on the streamed path too', async () => {
    // The same body expressed the way a raw form carries it. Taking the last
    // value here while dropping the array above would make one body mean two
    // different things depending on whether the host pre-parsed it.
    await expect(
      readForm(streamed('installation_id=42&installation_id=43&api_key=sk-x')),
    ).resolves.toEqual({ api_key: 'sk-x' });
  });

  test('drops a repeated field handed over as raw text', async () => {
    await expect(
      readForm(preparsed('installation_id=42&installation_id=43')),
    ).resolves.toEqual({});
  });

  test('refuses a body that is itself an array', async () => {
    // Object.entries(['42']) is [['0', '42']], so walking an array body would
    // build a form of numeric keys rather than refusing it.
    await expect(readForm(preparsed(['42', '43']))).resolves.toEqual({});
  });

  test('treats a body getter that throws as an empty form', async () => {
    // Vercel's req.body throws on a malformed payload. That is a bad request,
    // not a server fault, so it must not escape readForm.
    const req = Readable.from([]) as unknown as IncomingMessage;
    Object.defineProperty(req, 'body', {
      get() {
        throw new SyntaxError('Unexpected token in JSON');
      },
    });

    await expect(readForm(req)).resolves.toEqual({});
  });

  test('refuses a body past the size cap', async () => {
    const huge = 'x'.repeat(64 * 1024 + 1);

    await expect(readForm(streamed(`api_key=${huge}`))).rejects.toThrow(
      /too large/,
    );
  });
});

/**
 * Both the OAuth redirect and the settings link customers follow are built
 * from this, so it has to be an origin that stays put. Raised on PR #6:
 * VERCEL_URL was preferred, and it is the generated per-deployment hostname.
 */
describe('baseUrl on Vercel', () => {
  const req = { headers: { host: 'ignored.example' } } as IncomingMessage;
  const saved = { ...process.env };

  beforeEach(() => {
    delete process.env.APP_BASE_URL;
    delete process.env.VERCEL_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  });

  afterAll(() => {
    process.env = saved;
  });

  test('an explicit APP_BASE_URL wins over everything', () => {
    process.env.APP_BASE_URL = 'https://configured.example';
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'prod.example';
    process.env.VERCEL_URL = 'deployment-xyz.vercel.app';

    expect(baseUrl(req)).toBe('https://configured.example');
  });

  // The whole point: the per-deployment hostname must not be chosen when a
  // stable one is available.
  test('the stable production domain beats the per-deployment hostname', () => {
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'app.example.com';
    process.env.VERCEL_URL = 'app-git-some-branch-team.vercel.app';

    expect(baseUrl(req)).toBe('https://app.example.com');
  });

  test('a preview deployment still gets the production origin', () => {
    // VERCEL_PROJECT_PRODUCTION_URL is documented as always set, previews
    // included, which is exactly why a preview sign-in can complete at all.
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'app.example.com';
    process.env.VERCEL_URL = 'app-git-claude-feature-team.vercel.app';

    expect(baseUrl(req)).not.toContain('git-claude-feature');
  });

  test('the per-deployment hostname is still a last resort', () => {
    process.env.VERCEL_URL = 'only-this.vercel.app';

    expect(baseUrl(req)).toBe('https://only-this.vercel.app');
  });

  test('neither variable set falls back to the request host', () => {
    expect(baseUrl(req)).toBe('https://ignored.example');
  });
});

describe('sendHtml headers', () => {
  const sent = () => {
    const headers: Record<string, string> = {};
    const res = {
      statusCode: 0,
      setHeader: (k: string, v: string) => {
        headers[k] = v;
      },
      end: () => undefined,
    } as unknown as Parameters<typeof sendHtml>[0];

    sendHtml(res, 200, '<p>hi</p>');

    return headers;
  };

  /**
   * The settings form POSTs to the same origin, and api/settings/key.ts
   * compares the arriving Origin against this deployment's origin. Per Fetch,
   * a document whose referrer policy is no-referrer has the Origin header of
   * its non-GET requests serialized as "null", so that policy silently broke
   * every save for every customer until it was found during the first real
   * sign-in. Measured in Chromium: no-referrer sent "Origin: null";
   * same-origin sent the real origin.
   */
  test('the referrer policy does not null out the Origin header', () => {
    expect(sent()['Referrer-Policy']).toBe('same-origin');
    expect(sent()['Referrer-Policy']).not.toBe('no-referrer');
  });

  test('the other hardening headers are still set', () => {
    const headers = sent();

    expect(headers['Cache-Control']).toBe('no-store');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['X-Frame-Options']).toBe('DENY');
  });
});

describe('APP_BASE_URL is validated, not taken at face value', () => {
  const req = { headers: { host: 'fallback.example' } } as IncomingMessage;
  const keys = ['APP_BASE_URL', 'VERCEL_URL', 'VERCEL_PROJECT_PRODUCTION_URL'];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of keys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of keys) {
      const value = saved[key];

      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  /**
   * The value this App was nearly configured with. A bare host is not a URL,
   * so the redirect_uri built from it is not one either, and GitHub answers
   * "The redirect_uri is not associated with this application" without
   * naming the variable at fault.
   */
  test('a host with no scheme is not an origin', () => {
    process.env.APP_BASE_URL = 'ai-code-review.dev';

    expect(configuredOrigin()).toBeNull();
  });

  test('a non-http scheme is not an origin', () => {
    process.env.APP_BASE_URL = 'ftp://example.com';

    expect(configuredOrigin()).toBeNull();
  });

  /**
   * Reads as trusted.example, resolves to attacker.example. Normalizing it
   * to the host it really means would silently accept the deception; there
   * is no legitimate reason to write one here.
   */
  test('credentials before the host are refused outright', () => {
    process.env.APP_BASE_URL = 'https://trusted.example@attacker.example';

    expect(configuredOrigin()).toBeNull();
  });

  test('a path, query or fragment is normalized away', () => {
    process.env.APP_BASE_URL = 'https://example.com/app?x=1#y';

    expect(configuredOrigin()).toBe('https://example.com');
  });

  /**
   * api/settings/key.ts compares this against a browser's Origin, which
   * carries neither a default port nor upper case, so the stored form has to
   * be folded the same way or the comparison fails on a value that looks
   * correct.
   */
  test('host case and the default port are folded, as a browser sends them', () => {
    process.env.APP_BASE_URL = 'https://EXAMPLE.com:443';

    expect(configuredOrigin()).toBe('https://example.com');
  });

  test('a trailing slash is still accepted', () => {
    process.env.APP_BASE_URL = 'https://example.com/';

    expect(configuredOrigin()).toBe('https://example.com');
  });

  // http stays usable: the integration suite and local development both run
  // against a loopback address over http.
  test('http is allowed, for local development', () => {
    process.env.APP_BASE_URL = 'http://127.0.0.1:3000';

    expect(configuredOrigin()).toBe('http://127.0.0.1:3000');
  });

  // baseUrl is the forgiving caller: it has a request to fall back on, so an
  // unusable value leaves it where it would be with nothing configured.
  // /api/auth/login calls configuredOrigin instead, and fails closed.
  test('an unusable value leaves baseUrl on the request host', () => {
    process.env.APP_BASE_URL = 'ai-code-review.dev';

    expect(baseUrl(req)).toBe('https://fallback.example');
  });
});
