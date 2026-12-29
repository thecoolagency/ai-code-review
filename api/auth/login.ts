import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  authorizeUrl,
  isOAuthConfigured,
  STATE_COOKIE,
} from '../../src/github-auth.js';
import {
  configuredOrigin,
  redirect,
  sendHtml,
  setCookie,
} from '../../src/http.js';
import { errorPage } from '../../src/settings-page.js';

/** Starts the user-to-server OAuth flow for the settings page. */
/**
 * A host or URL reduced to the one spelling both sides can be compared in.
 *
 * Returns null rather than throwing, so a bad value becomes an explanation
 * instead of a 500.
 */
const normalizedOrigin = (value: string): string | null => {
  try {
    return new URL(value.includes('//') ? value : `https://${value}`).host;
  } catch {
    return null;
  }
};

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (!isOAuthConfigured()) {
    sendHtml(
      res,
      500,
      errorPage(
        'Sign-in is not configured on this deployment: GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are missing.',
      ),
    );
    return;
  }

  // The state cookie is host-only — setCookie sets no Domain — so it can only
  // be read back by the host that set it. If this request arrived on a
  // different host than the origin the callback will land on, the cookie is
  // written here and looked for there, the comparison finds nothing, and the
  // callback rejects the sign-in with a bare 400.
  //
  // That is exactly what happens on a Vercel preview: the canonical origin is
  // the project's production domain, deliberately, because that is the only
  // one that can match the single Callback URL registered on the App. The
  // round trip cannot be made to work from here, so say why rather than
  // spending it. Raised on PR #6 against the commit that started preferring
  // the production domain — whose message wrongly claimed a preview sign-in
  // would simply complete against production.
  // configuredOrigin, not baseUrl. baseUrl falls back to the request's own
  // Host header, which made this check circular: with nothing configured, the
  // arriving Host became the canonical origin and matched itself, so every
  // host was accepted and the redirect_uri was built from whatever was sent.
  // GitHub refuses a redirect_uri that is not the registered Callback URL, so
  // this was not an account takeover, but a check that silently does nothing
  // is worse than no check — it reads as covered. Measured on PR #6.
  const canonical = configuredOrigin();

  // Fails closed. Without a configured origin there is no fact to compare the
  // arriving Host against, and the only thing left to compare it with is
  // itself. An operator who has not set APP_BASE_URL gets told so here rather
  // than finding out from GitHub at the end of the round trip.
  if (canonical === null) {
    sendHtml(
      res,
      500,
      errorPage(
        `This deployment has no canonical origin configured, so it cannot ` +
          `tell which host a sign-in may start from. Set APP_BASE_URL to the ` +
          `origin the App is served from, such as https://example.com.`,
      ),
    );
    return;
  }

  const canonicalHost = normalizedOrigin(canonical);

  // APP_BASE_URL is operator input and reaches here unparsed. Without this a
  // typo surfaced as an unexplained 500 from new URL() rather than as the
  // configuration error it is.
  if (canonicalHost === null) {
    sendHtml(
      res,
      500,
      errorPage(
        `This deployment's APP_BASE_URL is not a valid URL, so it cannot ` +
          `build the address GitHub must return to. Set it to the origin ` +
          `the App is served from, such as https://example.com.`,
      ),
    );
    return;
  }

  // Host is raw request input and is compared against a host that came out of
  // URL parsing, so the two have to be normalized the same way before they can
  // be compared at all. "EXAMPLE.com" and "example.com:443" are the canonical
  // host, and a literal !== rejected both — turning a check meant to catch
  // previews into one that turned away legitimate sign-ins. Parsing each side
  // the same way folds case and strips the default port. Raised on PR #6
  // against the commit that added the check.
  const arrivedOn = req.headers.host;
  const requestHost = arrivedOn ? normalizedOrigin(arrivedOn) : null;

  // Fails closed. A missing or unparseable Host cannot be shown to match the
  // one Callback URL registered on the App, and proceeding would spend the
  // round trip to fail at the callback instead — which is the thing this
  // check exists to avoid.
  if (requestHost !== canonicalHost) {
    sendHtml(
      res,
      400,
      errorPage(
        `Sign in from ${canonical} instead. This request arrived on ` +
          `${arrivedOn ?? 'a host it did not state'}, and GitHub can only ` +
          `return to the one Callback URL ` +
          `registered on the App, so a sign-in started here cannot complete. ` +
          `Previews and alternate hostnames cannot sign in; set APP_BASE_URL ` +
          `if the canonical origin shown here is wrong.`,
      ),
    );
    return;
  }

  // CSRF protection for the callback: a random value mirrored in a cookie
  // and in the state parameter, compared when GitHub sends the user back.
  const state = randomBytes(32).toString('base64url');

  setCookie(res, {
    name: STATE_COOKIE,
    value: state,
    maxAge: 600,
  });

  redirect(res, authorizeUrl(state, `${canonical}/api/auth/callback`));
}
