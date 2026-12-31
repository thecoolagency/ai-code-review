import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  administrableInstallations,
  openSession,
  SESSION_COOKIE,
} from '../../src/github-auth.js';
import { baseUrl, parseCookies, sendHtml } from '../../src/http.js';
import { describeError } from '../../src/log.js';
import {
  errorPage,
  settingsPage,
  signInPage,
  type InstallationView,
} from '../../src/settings-page.js';
import { getView, isConfigured } from '../../src/store.js';

const NOTICES: Record<string, { kind: 'ok' | 'bad'; message: string }> = {
  saved: { kind: 'ok', message: 'Settings saved.' },
  removed: { kind: 'ok', message: 'Key removed.' },
  denied: { kind: 'bad', message: 'Sign-in was cancelled.' },
  forbidden: {
    kind: 'bad',
    message: 'You do not administer that installation.',
  },
  invalid: { kind: 'bad', message: 'That did not look like an API key.' },
  failed: { kind: 'bad', message: 'Saving failed. Please try again.' },
};

/** The settings page: one card per installation the user administers. */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? '/', baseUrl(req));
  const notice = NOTICES[url.searchParams.get('notice') ?? ''];

  if (!isConfigured()) {
    sendHtml(
      res,
      500,
      errorPage(
        'This deployment has no settings store: DATABASE_URL is not set.',
      ),
    );
    return;
  }

  const session = openSession(parseCookies(req)[SESSION_COOKIE]);

  if (!session) {
    sendHtml(
      res,
      200,
      signInPage(
        '/api/auth/login',
        notice?.kind === 'bad' ? notice.message : undefined,
      ),
    );
    return;
  }

  try {
    const installations = await administrableInstallations(session);

    const views: InstallationView[] = await Promise.all(
      installations.map(async (installation) => ({
        ...installation,
        ...(await getView(installation.id)),
      })),
    );

    sendHtml(res, 200, settingsPage(session.login, views, notice));
  } catch (error) {
    console.error('settings page failed', describeError(error));
    sendHtml(
      res,
      502,
      errorPage('Could not reach GitHub to list your installations.'),
    );
  }
}
