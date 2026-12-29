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
});
