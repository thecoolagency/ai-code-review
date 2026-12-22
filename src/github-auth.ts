import { decrypt, encrypt, safeEqual } from './crypto.js';

/**
 * User-to-server OAuth for the settings page, and the authorization check
 * that decides which installations a signed-in user may configure.
 *
 * Nothing here trusts the session cookie for authorization. The cookie only
 * carries a GitHub token; which installations that token may configure is
 * asked of GitHub on every request.
 */

const USER_AGENT = 'codereview-ai-tca';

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

const githubJson = async <T>(path: string, token: string): Promise<T> => {
  const response = await fetch(`${apiBase()}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': USER_AGENT,
    },
  });

  if (!response.ok) {
    throw new GitHubError(
      `GitHub ${path} responded ${response.status}`,
      response.status,
    );
  }

  return (await response.json()) as T;
};

/** Trade an OAuth code for a user access token. */
export const exchangeCode = async (
  code: string,
  redirectUri: string,
): Promise<string> => {
  const response = await fetch(`${serverBase()}/login/oauth/access_token`, {
    method: 'POST',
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
  encrypt(JSON.stringify(session));

export const openSession = (sealed: string | undefined): Session | null => {
  if (!sealed) {
    return null;
  }

  try {
    const session = JSON.parse(decrypt(sealed)) as Session;

    if (
      typeof session.token !== 'string' ||
      typeof session.login !== 'string' ||
      typeof session.userId !== 'number' ||
      typeof session.expiresAt !== 'number' ||
      session.expiresAt < Date.now()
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
  const { installations } = await githubJson<{
    installations: {
      id: number;
      target_type: string;
      account: { login: string; id: number } | null;
    }[];
  }>('/user/installations?per_page=100', session.token);

  const allowed = await Promise.all(
    installations.map(async (installation) => {
      const account = installation.account;

      if (!account) {
        return null;
      }

      const entry: Installation = {
        id: installation.id,
        account: account.login,
        targetType:
          installation.target_type === 'Organization' ? 'Organization' : 'User',
      };

      if (entry.targetType === 'User') {
        // A personal installation belongs to exactly one account. Compare
        // ids, not logins: a login can be changed and reused.
        return account.id === session.userId ? entry : null;
      }

      try {
        const membership = await githubJson<{ role: string; state: string }>(
          `/orgs/${encodeURIComponent(account.login)}/memberships/${encodeURIComponent(session.login)}`,
          session.token,
        );

        return membership.state === 'active' && membership.role === 'admin'
          ? entry
          : null;
      } catch (error) {
        // No readable membership means no demonstrated admin rights, so the
        // installation is excluded either way. But a 403 is an operator
        // problem, not the customer's: reading an organization membership
        // needs the "Members" (read) organization permission, and without it
        // every organization would silently look unadministered. Say so,
        // rather than letting it read as "you administer nothing".
        if (error instanceof GitHubError && error.status === 403) {
          console.error(
            `cannot read ${account.login} membership: the App is missing the ` +
              'Members (read) organization permission, so its organization ' +
              'installations cannot be configured',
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
  Boolean(fromCookie && fromQuery && safeEqual(fromCookie, fromQuery));
