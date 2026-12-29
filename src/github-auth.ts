import * as envelope from './crypto.js';
import * as seal from './crypto-write.js';

/**
 * User-to-server OAuth for the settings page, and the authorization check
 * that decides which installations a signed-in user may configure.
 *
 * Nothing here trusts the session cookie for authorization. The cookie only
 * carries a GitHub token; which installations that token may configure is
 * asked of GitHub on every request.
 */

const USER_AGENT = 'codereview-ai-tca';

/**
 * How long to wait on GitHub before giving up.
 *
 * fetch has no timeout of its own, so without this a slow or unresponsive
 * GitHub — or a GitHub Enterprise host behind a wedged proxy — holds a
 * settings request open until something upstream kills it. The settings page
 * makes one of these per installation, so an unbounded wait is the difference
 * between a page that errors and a page that never answers.
 */
const REQUEST_TIMEOUT_MS = 10_000;

const trimSlash = (value: string): string => value.replace(/\/$/, '');

/**
 * Where GitHub lives. Configurable so the App can be pointed at a GitHub
 * Enterprise Server instance, and so the routes can be exercised against a
 * stub. The names match the variables GitHub Actions already sets.
 */
const apiBase = (): string =>
  trimSlash(process.env.GITHUB_API_URL || 'https://api.github.com');

const serverBase = (): string =>
  trimSlash(process.env.GITHUB_SERVER_URL || 'https://github.com');

/** How long a signed-in session lasts, in seconds. */
export const SESSION_MAX_AGE = 8 * 60 * 60;

export const SESSION_COOKIE = 'cr_session';
export const STATE_COOKIE = 'cr_oauth_state';

export type Session = {
  token: string;
  login: string;
  userId: number;
  expiresAt: number;
};

export type Installation = {
  id: number;
  account: string;
  targetType: 'User' | 'Organization';
};

export class OAuthNotConfiguredError extends Error {}

const clientId = (): string => {
  const value = process.env.GITHUB_CLIENT_ID;

  if (!value) {
    throw new OAuthNotConfiguredError('GITHUB_CLIENT_ID is not set');
  }

  return value;
};

const clientSecret = (): string => {
  const value = process.env.GITHUB_CLIENT_SECRET;

  if (!value) {
    throw new OAuthNotConfiguredError('GITHUB_CLIENT_SECRET is not set');
  }

  return value;
};

export const isOAuthConfigured = (): boolean =>
  Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);

export const authorizeUrl = (state: string, redirectUri: string): string => {
  const params = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri,
    state,
    // No scopes. A GitHub App's user-to-server token can read the user's
    // installations without any OAuth scope, and asking for more than that
    // on a settings page would be hard to justify to a customer.
    scope: '',
  });

  return `${serverBase()}/login/oauth/authorize?${params}`;
};

/** A non-2xx answer from GitHub, carrying the status so callers can tell
 *  "you are not an admin" apart from "this App cannot read memberships". */
export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'GitHubError';
  }
}

/**
 * The URL of the next page, from a Link header, or null at the last page.
 *
 * The header is response data, and the request that follows it carries the
 * user's GitHub token. A next link pointing at another origin would send that
 * token there, so anything off the configured API origin is refused rather
 * than followed. api.github.com would not do this, but GITHUB_API_URL can
 * point at an Enterprise host or a proxy.
 */
const nextPage = (
  link: string | null,
  requestUrl: string,
  base: string,
): string | null => {
  const match = link?.match(/<([^>]+)>;\s*rel="next"/);

  if (!match) {
    return null;
  }

  let next: URL;

  try {
    // Resolved against the URL this Link header came back from, which is the
    // base RFC 3986 gives a relative reference. Resolving against the API root
    // instead looks equivalent and is not: only a root-relative target
    // survives it. "?page=2" resolves to the root carrying a page number, with
    // the endpoint dropped, and "installations?page=2" replaces the root's
    // last segment. Both land on the right origin, so the check below waves
    // them through and the wrong URL is fetched — a silent wrong answer, where
    // refusing the link was at least loud.
    next = new URL(match[1], requestUrl);
  } catch {
    throw new Error('GitHub sent a next page link that is not a URL');
  }

  if (next.origin !== new URL(base).origin) {
    throw new Error(
      `refusing to follow a next page link to ${next.origin}, which is not ${new URL(base).origin}`,
    );
  }

  return next.toString();
};

/**
 * Read every page of a list endpoint.
 *
 * GitHub caps a page at 100 entries and advertises the next one through the
 * Link header. Reading only the first page would silently drop a user's
 * remaining installations, which looks like "you do not administer those"
 * rather than a truncated list.
 */
const githubJsonAllPages = async <T>(
  path: string,
  token: string,
  entries: (body: unknown) => T[],
): Promise<T[]> => {
  const base = apiBase();
  const collected: T[] = [];
  let url: string | null = `${base}${path}`;

  // GitHub allows at most 100 per page, so this is 10,000 installations: far
  // past anything real, but bounded so a malformed Link cannot spin forever.
  for (let page = 0; url && page < 100; page += 1) {
    const response: Response = await githubFetch(url, token);
    collected.push(...entries(await response.json()));
    url = nextPage(response.headers.get('link'), url, base);
  }

  // Stopping at the cap would hand back a partial list, and a missing
  // installation reads as one the user may not configure. Refuse instead.
  if (url) {
    throw new Error(`more than 100 pages of ${path}; refusing a partial list`);
  }

  return collected;
};

const githubFetch = async (url: string, token: string): Promise<Response> => {
  const response = await fetch(url, {
    // Never follow a redirect while carrying the user's token. nextPage()
    // refuses a pagination link that points off the API origin, but fetch
    // follows redirects on its own by default, which is the same leak by
    // another route: a 302 from the API host would forward this
    // Authorization header to wherever it pointed. No GitHub REST endpoint
    // used here redirects, so treat one as a fault rather than following it.
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': USER_AGENT,
    },
  });

  if (!response.ok) {
    // The path only, never the full URL: a Link header carries query
    // parameters that need not end up in a log line.
    throw new GitHubError(
      `GitHub ${new URL(url).pathname} responded ${response.status}`,
      response.status,
    );
  }

  return response;
};

const githubJson = async <T>(path: string, token: string): Promise<T> =>
  (await githubFetch(`${apiBase()}${path}`, token)).json() as Promise<T>;

/** Trade an OAuth code for a user access token. */
export const exchangeCode = async (
  code: string,
  redirectUri: string,
): Promise<string> => {
  const response = await fetch(`${serverBase()}/login/oauth/access_token`, {
    method: 'POST',
    // As in githubFetch, and for a stronger reason: this body carries the
    // App's own client secret, not one user's token. Following a redirect
    // would resend it to wherever the redirect pointed.
    redirect: 'error',
    // Not retried on timeout: a token exchange that timed out may already
    // have been processed, and an OAuth code is single-use.
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
    },
    body: JSON.stringify({
      client_id: clientId(),
      client_secret: clientSecret(),
      code,
      redirect_uri: redirectUri,
    }),
  });

  if (!response.ok) {
    throw new Error(`token exchange responded ${response.status}`);
  }

  const body = (await response.json()) as {
    access_token?: string;
    error_description?: string;
    error?: string;
  };

  if (!body.access_token) {
    // GitHub reports OAuth failures with HTTP 200 and an error body.
    throw new Error(
      `token exchange failed: ${body.error_description ?? body.error ?? 'no token returned'}`,
    );
  }

  return body.access_token;
};

export const createSession = async (token: string): Promise<Session> => {
  const viewer = await githubJson<{ login: string; id: number }>(
    '/user',
    token,
  );

  return {
    token,
    login: viewer.login,
    userId: viewer.id,
    expiresAt: Date.now() + SESSION_MAX_AGE * 1000,
  };
};

export const sealSession = (session: Session): string =>
  seal.encrypt(JSON.stringify(session), envelope.SESSION);

export const openSession = (sealed: string | undefined): Session | null => {
  if (!sealed) {
    return null;
  }

  try {
    const session = JSON.parse(
      envelope.decrypt(sealed, envelope.SESSION),
    ) as Session;

    if (
      typeof session.token !== 'string' ||
      typeof session.login !== 'string' ||
      !Number.isInteger(session.userId) ||
      // Number.isFinite, not typeof: Infinity is a number and is never less
      // than any clock reading, so an infinite expiry would read as "not yet
      // expired" for good. This is reachable, not theoretical — 1e999 is
      // valid JSON and JSON.parse returns Infinity for it — so a payload
      // carrying that number would have produced a session that never times
      // out. NaN cannot arrive this way, but is refused by the same check.
      !Number.isFinite(session.expiresAt) ||
      session.expiresAt <= Date.now()
    ) {
      return null;
    }

    return session;
  } catch {
    // Tampered, stale under an old master key, or not a session at all.
    return null;
  }
};

/**
 * The installations this user may configure.
 *
 * `GET /user/installations` lists installations of this App that the user can
 * see, which for an organization includes plain members. Setting the key that
 * pays for an organization's reviews is an admin decision, so organization
 * installations are additionally checked against the user's membership role.
 */
export const administrableInstallations = async (
  session: Session,
): Promise<Installation[]> => {
  type RawInstallation = {
    id: number;
    target_type: string;
    account: { login: string; id: number } | null;
  };

  const installations = await githubJsonAllPages<RawInstallation>(
    '/user/installations?per_page=100',
    session.token,
    (body) =>
      (body as { installations?: RawInstallation[] }).installations ?? [],
  );

  const allowed = await Promise.all(
    installations.map(async (installation) => {
      const account = installation.account;

      if (!account) {
        return null;
      }

      // Anything that is not one of the two known kinds is refused rather than
      // treated as personal, which is the weaker of the two checks.
      if (
        installation.target_type !== 'Organization' &&
        installation.target_type !== 'User'
      ) {
        return null;
      }

      const entry: Installation = {
        id: installation.id,
        account: account.login,
        targetType: installation.target_type,
      };

      if (entry.targetType === 'User') {
        // A personal installation belongs to exactly one account. Compare
        // ids, not logins: a login can be changed and reused.
        return account.id === session.userId ? entry : null;
      }

      try {
        // Deliberately the endpoint that carries no username: it answers for
        // whoever holds the token. Building a URL from the login stored in the
        // session would check the wrong person if the user renamed and someone
        // else took the old login while the session was still valid — the very
        // reuse the personal branch above avoids by comparing ids.
        const membership = await githubJson<{ role: string; state: string }>(
          `/user/memberships/orgs/${encodeURIComponent(account.login)}`,
          session.token,
        );

        return membership.state === 'active' && membership.role === 'admin'
          ? entry
          : null;
      } catch (error) {
        // No readable membership means no demonstrated admin rights, so the
        // installation is excluded either way.
        //
        // A 404 is the ordinary "not a member" answer. Anything else means the
        // question could not be asked, which is worth seeing: the most likely
        // cause is the missing Members (read) permission, but SSO enforcement,
        // a blocked App and rate limiting all land here too, so the message
        // reports rather than concludes.
        if (!(error instanceof GitHubError) || error.status !== 404) {
          const status =
            error instanceof GitHubError ? error.status : 'no response';

          console.error(
            `could not read the caller's ${account.login} membership ` +
              `(${status}), so it is treated as not administered. If this is ` +
              'every organization, the App is probably missing the Members ' +
              '(read) organization permission; it can also mean SSO ' +
              'authorization, a blocked App, or rate limiting.',
          );
        }

        return null;
      }
    }),
  );

  return allowed.filter((entry): entry is Installation => entry !== null);
};

/** Whether this session may configure this installation. */
export const mayConfigure = async (
  session: Session,
  installationId: number,
): Promise<boolean> => {
  const installations = await administrableInstallations(session);
  return installations.some(
    (installation) => installation.id === installationId,
  );
};

export const stateMatches = (
  fromCookie: string | undefined,
  fromQuery: string | undefined,
): boolean =>
  Boolean(fromCookie && fromQuery && seal.safeEqual(fromCookie, fromQuery));
