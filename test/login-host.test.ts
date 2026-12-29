import type { IncomingMessage, ServerResponse } from 'node:http';

import handler from '../api/auth/login';

/**
 * The OAuth state cookie is host-only, so a sign-in that starts on one host
 * and returns to another can never complete — the callback looks for a cookie
 * that was written somewhere else and rejects with a bare 400. Preferring the
 * canonical production origin is correct (it is the only host that can match
 * the Callback URL registered on the App), so the fix is to explain that here
 * rather than spend a round trip discovering it. Raised on PR #6.
 */
describe('signing in from the wrong host', () => {
  const saved = { ...process.env };

  const res = () => {
    const sent = { status: 0, body: '', location: '' };
    // sendHtml and redirect both assign res.statusCode and then call end(),
    // so the status has to be read off the object rather than from writeHead.
    const r = {
      statusCode: 200,
      setHeader(name: string, value: string) {
        if (name.toLowerCase() === 'location') sent.location = String(value);
      },
      getHeader: () => undefined,
      end(body?: string) {
        if (body) sent.body = body;
        sent.status = r.statusCode;
      },
    };

    return { sent, res: r as unknown as ServerResponse };
  };

  const req = (host: string) =>
    ({
      headers: { host },
      method: 'GET',
      url: '/api/auth/login',
    }) as unknown as IncomingMessage;

  beforeEach(() => {
    process.env.GITHUB_CLIENT_ID = 'Iv1.test';
    process.env.GITHUB_CLIENT_SECRET = 'secret';
    process.env.APP_BASE_URL = 'https://app.example.com';
    delete process.env.VERCEL_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  });

  afterAll(() => {
    process.env = saved;
  });

  test('a preview host is refused with an explanation, not a redirect', async () => {
    const { res: r, sent } = res();
    await handler(req('app-git-branch-team.vercel.app'), r);

    expect(sent.status).toBe(400);
    expect(sent.body).toContain('https://app.example.com');
    expect(sent.body).toContain('cannot complete');
    expect(sent.location).toBe('');
  });

  test('the canonical host proceeds to GitHub', async () => {
    const { res: r, sent } = res();
    await handler(req('app.example.com'), r);

    expect(sent.location).toContain('github.com/login/oauth/authorize');
    expect(sent.status).not.toBe(400);
  });

  // The refusal echoes the Host header, which the client controls.
  test('a hostile Host header is escaped, not reflected', async () => {
    const { res: r, sent } = res();
    await handler(req('<script>alert(1)</script>'), r);

    expect(sent.status).toBe(400);
    expect(sent.body).not.toContain('<script>alert(1)</script>');
    expect(sent.body).toContain('&lt;script&gt;');
  });

  /**
   * The Host header is raw request input; the canonical host comes out of URL
   * parsing. Comparing them literally rejected spellings that are the same
   * host, so a check meant to catch previews turned away legitimate sign-ins.
   * Raised on PR #6.
   */
  test.each([
    ['uppercase', 'APP.EXAMPLE.COM'],
    ['mixed case', 'App.Example.Com'],
    ['an explicit default port', 'app.example.com:443'],
  ])('%s is still the canonical host', async (_name, host) => {
    const { res: r, sent } = res();
    await handler(req(host), r);

    expect(sent.location).toContain('github.com/login/oauth/authorize');
    expect(sent.status).not.toBe(400);
  });

  // Fails closed: a host that cannot be shown to match is not let through,
  // since the round trip would only fail later at the callback.
  test.each([
    ['unparseable', 'not a host'],
    ['empty', ''],
  ])('a %s Host is refused', async (_name, host) => {
    const { res: r, sent } = res();
    await handler(req(host), r);

    expect(sent.status).toBe(400);
    expect(sent.location).toBe('');
  });

  test('a misconfigured APP_BASE_URL explains itself instead of a bare 500', async () => {
    process.env.APP_BASE_URL = 'not://a valid url at all';

    const { res: r, sent } = res();
    await handler(req('app.example.com'), r);

    expect(sent.status).toBe(500);
    expect(sent.body).toContain('APP_BASE_URL');
  });

  /**
   * The host check was circular when nothing configured an origin: baseUrl
   * fell back to the request's own Host header, so the arriving Host became
   * the canonical origin and matched itself. Measured on PR #6 — this exact
   * request returned 302 with
   * redirect_uri=https%3A%2F%2Fattacker.example%2Fapi%2Fauth%2Fcallback.
   * GitHub refuses a redirect_uri that is not the registered Callback URL, so
   * nothing was taken over, but the check reported coverage it did not have.
   */
  test('an unconfigured deployment refuses instead of trusting Host', async () => {
    delete process.env.APP_BASE_URL;
    const { res: r, sent } = res();

    await handler(req('attacker.example'), r);

    expect(sent.status).toBe(500);
    expect(sent.location).toBe('');
    expect(sent.body).toContain('APP_BASE_URL');
    // The supplied host must not come back as the origin to trust.
    expect(sent.body).not.toContain('attacker.example');
  });

  test('a blank APP_BASE_URL is not a configured origin', async () => {
    process.env.APP_BASE_URL = '   ';
    const { res: r, sent } = res();

    await handler(req('attacker.example'), r);

    expect(sent.status).toBe(500);
    expect(sent.location).toBe('');
  });

  describe('a Vercel production domain is a configured origin', () => {
    beforeEach(() => {
      delete process.env.APP_BASE_URL;
      process.env.VERCEL_PROJECT_PRODUCTION_URL = 'app.vercel.app';
    });

    test('its own host proceeds to GitHub', async () => {
      const { res: r, sent } = res();

      await handler(req('app.vercel.app'), r);

      expect(sent.status).toBe(302);
      expect(sent.location).toContain(
        encodeURIComponent('https://app.vercel.app/api/auth/callback'),
      );
    });

    test('a preview host is still refused', async () => {
      const { res: r, sent } = res();

      await handler(req('app-git-branch-team.vercel.app'), r);

      expect(sent.status).toBe(400);
      expect(sent.location).toBe('');
    });
  });
});
