import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  createSession,
  exchangeCode,
  sealSession,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  stateMatches,
  STATE_COOKIE,
} from '../../src/github-auth.js';
import {
  baseUrl,
  clearCookie,
  parseCookies,
  redirect,
  sendHtml,
  setCookie,
} from '../../src/http.js';
import { describeError } from '../../src/log.js';
import { errorPage } from '../../src/settings-page.js';

/** Completes the OAuth flow and establishes the session cookie. */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const origin = baseUrl(req);
  const url = new URL(req.url ?? '/', origin);
  const code = url.searchParams.get('code') ?? undefined;
  const state = url.searchParams.get('state') ?? undefined;
  const cookies = parseCookies(req);

  // The state cookie is single-use whatever the outcome.
  clearCookie(res, STATE_COOKIE);

  if (url.searchParams.get('error')) {
    redirect(res, '/api/settings?notice=denied');
    return;
  }

  if (!code || !stateMatches(cookies[STATE_COOKIE], state)) {
    sendHtml(
      res,
      400,
      errorPage(
        'Sign-in could not be verified. Start again from the settings page.',
      ),
    );
    return;
  }

  try {
    const token = await exchangeCode(code, `${origin}/api/auth/callback`);
    const session = await createSession(token);

    setCookie(res, {
      name: SESSION_COOKIE,
      value: sealSession(session),
      maxAge: SESSION_MAX_AGE,
    });

    redirect(res, '/api/settings');
  } catch (error) {
    // Never surface the provider's message: it can echo the code back.
    console.error('oauth callback failed', describeError(error));
    sendHtml(res, 502, errorPage('GitHub sign-in failed. Please try again.'));
  }
}
