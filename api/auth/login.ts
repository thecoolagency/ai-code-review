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

  // CSRF protection for the callback: a random value mirrored in a cookie
  // and in the state parameter, compared when GitHub sends the user back.
  const state = randomBytes(32).toString('base64url');

  setCookie(res, {
    name: STATE_COOKIE,
    value: state,
    maxAge: 600,
  });

  redirect(res, authorizeUrl(state, `${baseUrl(req)}/api/auth/callback`));
}
