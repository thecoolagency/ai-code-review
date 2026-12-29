import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  authorizeUrl,
  isOAuthConfigured,
  STATE_COOKIE,
} from '../../src/github-auth.js';
import { baseUrl, redirect, sendHtml, setCookie } from '../../src/http.js';
import { errorPage } from '../../src/settings-page.js';

/** Starts the user-to-server OAuth flow for the settings page. */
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
  const canonical = baseUrl(req);
  const arrivedOn = req.headers.host;

  if (arrivedOn && arrivedOn !== new URL(canonical).host) {
    sendHtml(
      res,
      400,
      errorPage(
        `Sign in from ${canonical} instead. This request arrived on ` +
          `${arrivedOn}, and GitHub can only return to the one Callback URL ` +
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
