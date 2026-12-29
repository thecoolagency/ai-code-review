import {
  administrableInstallations,
  mayConfigure,
  openSession,
  sealSession,
  stateMatches,
  type Session,
} from '../src/github-auth';
import { SESSION } from '../src/crypto';
import { encrypt } from '../src/crypto-write';
import { tamperEnvelope } from './tamper';

const KEY = 'K'.repeat(43) + '=';

/**
 * Built fresh per test. A session created once at module load carries a fixed
 * expiry, so a slow or growing suite would start failing on the clock rather
 * than on behaviour.
 */
const makeSession = (): Session => ({
  token: 'gho_token',
  login: 'octocat',
  userId: 1,
  expiresAt: Date.now() + 60_000,
});

/** Put a variable back as it was found, absent included. */
const restoreEnv = (name: string, value: string | undefined): void => {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
};

let session: Session;
let realFetch: typeof global.fetch;
let realEncryptionKey: string | undefined;
let realApiUrl: string | undefined;

beforeEach(() => {
  // Captured per test, not at module load: an outer setup layer that changes
  // any of these in its own hook would otherwise be rolled back to the value
  // this file happened to load with, which is the order-dependence these
  // hooks exist to prevent.
  realFetch = global.fetch;
  realEncryptionKey = process.env.ENCRYPTION_KEY;
  realApiUrl = process.env.GITHUB_API_URL;

  // The suite asserts every request goes to the public API origin, so an
  // ambient GITHUB_API_URL — anyone pointed at GitHub Enterprise — would fail
  // 17 of these tests for a reason that has nothing to do with the code.
  delete process.env.GITHUB_API_URL;

  session = makeSession();
});

afterEach(() => {
  // Leave the globals as they were found, so one suite cannot affect another.
  // ENCRYPTION_KEY matters as much as fetch: a test here sets it to a second
  // master key, and leaving that behind makes later suites order-dependent.
  global.fetch = realFetch;

  restoreEnv('ENCRYPTION_KEY', realEncryptionKey);
  restoreEnv('GITHUB_API_URL', realApiUrl);

  jest.restoreAllMocks();
});

type Route = {
  /**
   * The JSON to answer with. As a function it is given the request URL, so one
   * route can return different records per page — which is what proves a page
   * walk accumulates each body rather than merely re-requesting.
   *
   * Typed as plain `unknown`: a union with `unknown` collapses to `unknown`,
   * so spelling the function arm here would buy no inference and only look
   * like it did. Callers passing a function annotate its parameter.
   */
  body: unknown;
  status?: number;
  /**
   * A Link header, for exercising pagination. As a function it is given the
   * request URL, so one route can answer page 1 with a next link and later
   * pages without one.
   */
  link?: string | ((url: URL) => string | undefined);
};

/** Every request must go here, and nowhere else. */
const API_ORIGIN = 'https://api.github.com';

/**
 * Stand in for GitHub. Routes are keyed by exact pathname — not by substring,
 * which would also match a login that happens to appear in a query string.
 *
 * The origin is asserted separately. Keying on the pathname catches a
 * malformed path but says nothing about where the request went, so without
 * this a call to another host with the right path would match a route and
 * pass: exactly the regression that matters, since GITHUB_API_URL is
 * configurable and a pagination link could name any host.
 */
const mockGitHub = (
  routes: Record<string, Route>,
  expectedOrigin: string = API_ORIGIN,
) => {
  const fetchMock = jest.fn(async (url: string | URL, init?: RequestInit) => {
    const parsed = new URL(typeof url === 'string' ? url : url.toString());

    expect(parsed.origin).toBe(expectedOrigin);

    const route = routes[parsed.pathname];

    if (!route) {
      return {
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({}),
      };
    }

    // Every one of these endpoints is authorized by the session's token;
    // sending the wrong one, or none, must not look like success.
    const auth = new Headers(init?.headers).get('authorization');
    expect(auth).toBe('Bearer gho_token');

    const status = route.status ?? 200;
    const headers = new Headers();
    const link =
      typeof route.link === 'function' ? route.link(parsed) : route.link;

    if (link) {
      headers.set('link', link);
    }

    return {
      ok: status >= 200 && status < 300,
      status,
      headers,
      json: async () =>
        typeof route.body === 'function'
          ? (route.body as (url: URL) => unknown)(parsed)
          : route.body,
    };
  });

  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

const installationsResponse = (
  installations: {
    id: number;
    target_type: string;
    account: { login: string; id: number } | null;
  }[],
) => ({ body: { installations } });

describe('session sealing', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = KEY;
  });

  test('round-trips a session', () => {
    expect(openSession(sealSession(session))).toEqual(session);
  });

  test('rejects a missing cookie', () => {
    expect(openSession(undefined)).toBeNull();
  });

  test('rejects a tampered cookie', () => {
    expect(openSession(tamperEnvelope(sealSession(session)))).toBeNull();
  });

  test('rejects an expired session', () => {
    const expired = sealSession({ ...session, expiresAt: Date.now() - 1 });

    expect(openSession(expired)).toBeNull();
  });

  test('rejects an expiry that JSON.stringify could not carry', () => {
    // JSON.stringify writes null for all three, so this covers the null case.
    for (const expiresAt of [NaN, Infinity, -Infinity]) {
      expect(JSON.parse(JSON.stringify({ expiresAt })).expiresAt).toBeNull();
      expect(openSession(sealSession({ ...session, expiresAt }))).toBeNull();
    }
  });

  test('rejects a sealed expiry of 1e999, which JSON.parse makes Infinity', () => {
    // Sealed by hand rather than through sealSession, because JSON.stringify
    // cannot emit this: 1e999 is valid JSON and JSON.parse returns Infinity,
    // which is a number and is never <= any clock reading. A payload carrying
    // it therefore used to open as a session that never expires. This is the
    // reachable case, so it is sealed with the real master key and goes
    // through the real decrypt path.
    const sealed = encrypt(
      `{"token":"gho_token","login":"octocat","userId":1,"expiresAt":1e999}`,
      SESSION,
    );

    expect(JSON.parse('{"e":1e999}').e).toBe(Infinity);
    expect(openSession(sealed)).toBeNull();
  });

  test('treats an expiry of exactly now as expired', () => {
    // The clock must be frozen. Unfrozen, a millisecond normally passes
    // between sealing and opening, so a `<` comparison also rejects and the
    // test passes whether or not the boundary is handled — it would report
    // success for the bug it exists to catch.
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));

    try {
      const sealed = sealSession({ ...session, expiresAt: Date.now() });

      expect(openSession(sealed)).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test('rejects a session sealed under a different master key', () => {
    const sealed = sealSession(session);
    process.env.ENCRYPTION_KEY = 'Z'.repeat(43) + '=';

    expect(openSession(sealed)).toBeNull();
  });
});

describe('stateMatches', () => {
  test('accepts an exact match', () => {
    expect(stateMatches('abc', 'abc')).toBe(true);
  });

  test('rejects a mismatch, and a missing value on either side', () => {
    expect(stateMatches('abc', 'abd')).toBe(false);
    expect(stateMatches(undefined, 'abc')).toBe(false);
    expect(stateMatches('abc', undefined)).toBe(false);
    expect(stateMatches(undefined, undefined)).toBe(false);
  });
});

describe('administrableInstallations', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = KEY;
  });

  test('includes the signed-in user’s own installation', async () => {
    mockGitHub({
      '/user/installations': installationsResponse([
        { id: 10, target_type: 'User', account: { login: 'octocat', id: 1 } },
      ]),
    });

    await expect(administrableInstallations(session)).resolves.toEqual([
      { id: 10, account: 'octocat', targetType: 'User' },
    ]);
  });

  test('excludes a personal installation owned by someone else', async () => {
    // `GET /user/installations` can list an installation the user can see but
    // does not own; configuring it must not be possible.
    mockGitHub({
      '/user/installations': installationsResponse([
        { id: 11, target_type: 'User', account: { login: 'someone', id: 999 } },
      ]),
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
  });

  test('excludes a personal installation whose login was reused', async () => {
    // Same login, different account id: ids are what is compared.
    mockGitHub({
      '/user/installations': installationsResponse([
        { id: 12, target_type: 'User', account: { login: 'octocat', id: 42 } },
      ]),
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
  });

  test('includes an organization installation when the user is an active admin', async () => {
    mockGitHub({
      '/user/installations': installationsResponse([
        {
          id: 20,
          target_type: 'Organization',
          account: { login: 'acme', id: 7 },
        },
      ]),
      '/user/memberships/orgs/acme': {
        body: { role: 'admin', state: 'active' },
      },
    });

    await expect(administrableInstallations(session)).resolves.toEqual([
      { id: 20, account: 'acme', targetType: 'Organization' },
    ]);
  });

  test('excludes an organization installation when the user is only a member', async () => {
    mockGitHub({
      '/user/installations': installationsResponse([
        {
          id: 21,
          target_type: 'Organization',
          account: { login: 'acme', id: 7 },
        },
      ]),
      '/user/memberships/orgs/acme': {
        body: { role: 'member', state: 'active' },
      },
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
  });

  test('excludes an organization installation when membership is pending', async () => {
    mockGitHub({
      '/user/installations': installationsResponse([
        {
          id: 22,
          target_type: 'Organization',
          account: { login: 'acme', id: 7 },
        },
      ]),
      '/user/memberships/orgs/acme': {
        body: { role: 'admin', state: 'pending' },
      },
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
  });

  test('excludes an organization installation when membership is unreadable', async () => {
    mockGitHub({
      '/user/installations': installationsResponse([
        {
          id: 23,
          target_type: 'Organization',
          account: { login: 'acme', id: 7 },
        },
      ]),
      '/user/memberships/orgs/acme': { body: {}, status: 403 },
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
  });

  test('follows pagination instead of truncating the list', async () => {
    // GitHub caps a page at 100 and advertises the rest through a Link header.
    // Reading only the first page would look like "you do not administer
    // those" rather than a truncated list.
    const fetchMock = mockGitHub({
      '/user/installations': {
        // Distinct records per page. Returning the same record twice would
        // also produce two entries, so it could not tell "accumulated both
        // bodies" apart from "parsed page one twice".
        body: (url: URL) => ({
          installations: [
            url.searchParams.get('page') === '2'
              ? {
                  id: 2,
                  target_type: 'User',
                  account: { login: 'octocat', id: 1 },
                }
              : {
                  id: 1,
                  target_type: 'User',
                  account: { login: 'octocat', id: 1 },
                },
          ],
        }),
        // Advertise a second page only on the first request, so the walk ends.
        link: (url) =>
          url.searchParams.get('page')
            ? undefined
            : '<https://api.github.com/user/installations?per_page=100&page=2>; rel="next"',
      },
    });

    // Both pages' installations must be present, in order.
    await expect(administrableInstallations(session)).resolves.toEqual([
      { id: 1, account: 'octocat', targetType: 'User' },
      { id: 2, account: 'octocat', targetType: 'User' },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      new URL(fetchMock.mock.calls[1][0] as string).searchParams.get('page'),
    ).toBe('2');
  });

  test('refuses a next page link pointing at another origin', async () => {
    // The Link header is response data and the next request carries the user's
    // GitHub token, so following it off-origin would hand the token over.
    const fetchMock = mockGitHub({
      '/user/installations': {
        body: {
          installations: [
            {
              id: 1,
              target_type: 'User',
              account: { login: 'octocat', id: 1 },
            },
          ],
        },
        link: '<https://evil.example.com/user/installations?page=2>; rel="next"',
      },
    });

    await expect(administrableInstallations(session)).rejects.toThrow(
      /refusing to follow a next page link to https:\/\/evil\.example\.com/,
    );

    // The off-origin page must never have been requested.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('refuses a partial list rather than stopping at the page cap', async () => {
    const fetchMock = mockGitHub({
      '/user/installations': {
        body: {
          installations: [
            {
              id: 1,
              target_type: 'User',
              account: { login: 'octocat', id: 1 },
            },
          ],
        },
        // Always advertises another page, so the cap is reached.
        link: '<https://api.github.com/user/installations?per_page=100&page=9>; rel="next"',
      },
    });

    await expect(administrableInstallations(session)).rejects.toThrow(
      /refusing a partial list/,
    );

    expect(fetchMock).toHaveBeenCalledTimes(100);
  });

  test('excludes an installation of an unrecognised target type', async () => {
    // Falling through to the personal branch would authorize it on the weaker
    // of the two checks.
    mockGitHub({
      '/user/installations': installationsResponse([
        {
          id: 5,
          target_type: 'Enterprise',
          account: { login: 'octocat', id: 1 },
        },
      ]),
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
  });

  test('stops walking pages when there is no next link', async () => {
    const fetchMock = mockGitHub({
      '/user/installations': installationsResponse([
        { id: 1, target_type: 'User', account: { login: 'octocat', id: 1 } },
      ]),
    });

    await expect(administrableInstallations(session)).resolves.toEqual([
      { id: 1, account: 'octocat', targetType: 'User' },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('reports a refused membership read as a missing permission', async () => {
    // Reading an organization membership needs the Members (read) permission.
    // Without it GitHub answers 403 and every organization installation looks
    // unadministered, which is an operator problem rather than the customer's:
    // it has to be visible somewhere, not swallowed.
    const logged: string[] = [];
    const error = jest
      .spyOn(console, 'error')
      .mockImplementation((message) => void logged.push(String(message)));

    mockGitHub({
      '/user/installations': installationsResponse([
        {
          id: 23,
          target_type: 'Organization',
          account: { login: 'acme', id: 7 },
        },
      ]),
      '/user/memberships/orgs/acme': { body: {}, status: 403 },
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
    expect(logged.join('\n')).toMatch(/Members \(read\)/);

    error.mockRestore();
  });

  test('stays quiet when the user is simply not a member', async () => {
    // A 404 is the ordinary "not in this organization" answer and must not be
    // reported as a misconfiguration.
    const logged: string[] = [];
    const error = jest
      .spyOn(console, 'error')
      .mockImplementation((message) => void logged.push(String(message)));

    mockGitHub({
      '/user/installations': installationsResponse([
        {
          id: 23,
          target_type: 'Organization',
          account: { login: 'acme', id: 7 },
        },
      ]),
      '/user/memberships/orgs/acme': { body: {}, status: 404 },
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
    expect(logged).toEqual([]);

    error.mockRestore();
  });

  test('skips an installation with no account', async () => {
    mockGitHub({
      '/user/installations': installationsResponse([
        { id: 24, target_type: 'User', account: null },
      ]),
    });

    await expect(administrableInstallations(session)).resolves.toEqual([]);
  });

  test('throws when GitHub cannot be reached, rather than reporting none', async () => {
    // Reporting an empty list on failure would read as "you administer
    // nothing" instead of "we could not check".
    mockGitHub({ '/user/installations': { body: {}, status: 500 } });

    await expect(administrableInstallations(session)).rejects.toThrow();
  });
});

describe('GitHub Enterprise', () => {
  // GITHUB_API_URL is a documented production setting, and the suite above
  // deletes it so that a developer's ambient value cannot break 17 tests. That
  // left the Enterprise path with no coverage at all, which is worse than the
  // flakiness it fixed: nothing here would notice if the origin check started
  // refusing an Enterprise host's own pagination links.
  const GHE = 'https://github.example.test';

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = KEY;
    process.env.GITHUB_API_URL = `${GHE}/api/v3`;
  });

  test('sends its requests to the configured host, not api.github.com', async () => {
    // mockGitHub asserts the origin of every request it receives, so passing
    // GHE here is the assertion: a request to api.github.com fails the suite.
    mockGitHub(
      {
        '/api/v3/user/installations': installationsResponse([
          { id: 10, target_type: 'User', account: { login: 'octocat', id: 1 } },
        ]),
      },
      GHE,
    );

    await expect(administrableInstallations(session)).resolves.toEqual([
      { id: 10, account: 'octocat', targetType: 'User' },
    ]);
  });

  test('follows a next page on the Enterprise host', async () => {
    const fetchMock = mockGitHub(
      {
        '/api/v3/user/installations': {
          body: (url: URL) => ({
            installations: [
              url.searchParams.get('page') === '2'
                ? {
                    id: 2,
                    target_type: 'User',
                    account: { login: 'octocat', id: 1 },
                  }
                : {
                    id: 1,
                    target_type: 'User',
                    account: { login: 'octocat', id: 1 },
                  },
            ],
          }),
          link: (url) =>
            url.searchParams.get('page')
              ? undefined
              : `<${GHE}/api/v3/user/installations?per_page=100&page=2>; rel="next"`,
        },
      },
      GHE,
    );

    await expect(administrableInstallations(session)).resolves.toEqual([
      { id: 1, account: 'octocat', targetType: 'User' },
      { id: 2, account: 'octocat', targetType: 'User' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('resolves a relative next page against the Enterprise host', async () => {
    // A relative target is valid in a Link header. api.github.com sends
    // absolute URLs, but a proxy in front of an Enterprise host need not, and
    // refusing one would silently truncate the installation list.
    const fetchMock = mockGitHub(
      {
        '/api/v3/user/installations': {
          body: (url: URL) => ({
            installations: [
              {
                id: url.searchParams.get('page') === '2' ? 2 : 1,
                target_type: 'User',
                account: { login: 'octocat', id: 1 },
              },
            ],
          }),
          link: (url) =>
            url.searchParams.get('page')
              ? undefined
              : '</api/v3/user/installations?per_page=100&page=2>; rel="next"',
        },
      },
      GHE,
    );

    await expect(administrableInstallations(session)).resolves.toEqual([
      { id: 1, account: 'octocat', targetType: 'User' },
      { id: 2, account: 'octocat', targetType: 'User' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['query-relative', '?per_page=100&page=2'],
    ['path-relative', 'installations?per_page=100&page=2'],
  ])('resolves a %s next page against the endpoint', async (_kind, target) => {
    // Both of these were resolved against the API root one commit ago, which
    // dropped or mangled the endpoint path and — because the result is still
    // on the configured origin — sailed past the origin check to fetch the
    // wrong URL. mockGitHub routes by exact pathname, so a mis-resolved link
    // misses the route and the installation list comes back short.
    const fetchMock = mockGitHub(
      {
        '/api/v3/user/installations': {
          body: (url: URL) => ({
            installations: [
              {
                id: url.searchParams.get('page') === '2' ? 2 : 1,
                target_type: 'User',
                account: { login: 'octocat', id: 1 },
              },
            ],
          }),
          link: (url) =>
            url.searchParams.get('page')
              ? undefined
              : `<${target}>; rel="next"`,
        },
      },
      GHE,
    );

    await expect(administrableInstallations(session)).resolves.toEqual([
      { id: 1, account: 'octocat', targetType: 'User' },
      { id: 2, account: 'octocat', targetType: 'User' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('still refuses a next page that leaves the Enterprise host', async () => {
    // The reason the origin check is pinned to the configured base rather than
    // to api.github.com: on Enterprise the token is for GHE, and a link to
    // api.github.com is just as much an exfiltration route as the reverse.
    mockGitHub(
      {
        '/api/v3/user/installations': {
          body: { installations: [] },
          link: '<https://api.github.com/user/installations?page=2>; rel="next"',
        },
      },
      GHE,
    );

    await expect(administrableInstallations(session)).rejects.toThrow(
      /refusing to follow a next page link/,
    );
  });
});

describe('mayConfigure', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = KEY;
  });

  test('allows an installation the user administers', async () => {
    mockGitHub({
      '/user/installations': installationsResponse([
        { id: 30, target_type: 'User', account: { login: 'octocat', id: 1 } },
      ]),
    });

    await expect(mayConfigure(session, 30)).resolves.toBe(true);
  });

  test('refuses an installation the user does not administer', async () => {
    mockGitHub({
      '/user/installations': installationsResponse([
        { id: 30, target_type: 'User', account: { login: 'octocat', id: 1 } },
      ]),
    });

    await expect(mayConfigure(session, 31)).resolves.toBe(false);
  });
});
