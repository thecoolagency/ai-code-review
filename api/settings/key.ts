import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  mayConfigure,
  openSession,
  SESSION_COOKIE,
} from '../../src/github-auth.js';
import {
  baseUrl,
  parseCookies,
  readForm,
  redirect,
  sendHtml,
} from '../../src/http.js';
import { describeError } from '../../src/log.js';
import { errorPage } from '../../src/settings-page.js';
import { deleteApiKey, putOptions } from '../../src/store.js';
import { putApiKey } from '../../src/store-write.js';

/**
 * An OpenAI key is opaque, so this checks shape rather than contents: no
 * whitespace or control characters, and a plausible length. The `sk-` prefix
 * is deliberately not required, because OPENAI_API_ENDPOINT lets an
 * installation point at a compatible provider that issues other formats.
 */
const looksLikeApiKey = (value: string): boolean =>
  value.length >= 20 &&
  value.length <= 512 &&
  // eslint-disable-next-line no-control-regex
  !/[\s\u0000-\u001f\u007f]/.test(value);

const parseMaxPatchLength = (raw: string | undefined): number | null => {
  if (!raw || raw.trim() === '') {
    return null;
  }

  const parsed = Number(raw);

  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

/**
 * The ignore list to store, or null to leave it unset.
 *
 * An empty answer is not the same as no answer. The form always submits this
 * field, so a submitted-but-empty value means the customer cleared the list and
 * wants nothing ignored; storing null there would read as "never configured"
 * and quietly reinstate the deployment-wide IGNORE. Null is reserved for the
 * field being absent altogether.
 */
const normalizeIgnore = (raw: string | undefined): string | null => {
  if (raw === undefined) {
    return null;
  }

  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n');
};

/** Saves or removes the key and options for one installation. */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const origin = baseUrl(req);

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Allow', 'POST');
    res.end();
    return;
  }

  // The session cookie is SameSite=Lax, which already keeps browsers from
  // sending it on a cross-site POST. Checking Origin as well costs nothing
  // and does not depend on that behaviour holding everywhere.
  const requestOrigin = req.headers.origin;

  if (requestOrigin && requestOrigin !== origin) {
    // Name both strings. "Cross-site request rejected" on its own is
    // indistinguishable from a broken deployment: during setup this fired
    // repeatedly from what was demonstrably the right host, and neither the
    // page, the function logs nor Vercel's runtime output said which two
    // values had failed to match, so diagnosing it meant probing the
    // endpoint by hand. /api/auth/login already names the host it arrived
    // on for exactly this reason.
    //
    // errorPage escapes its message, so reflecting the header cannot inject
    // markup; the cap stops a hostile Origin from filling the page.
    const stated =
      requestOrigin.length > 200
        ? `${requestOrigin.slice(0, 200)}...`
        : requestOrigin;

    sendHtml(
      res,
      403,
      errorPage(
        `Cross-site request rejected. This form was submitted from ` +
          `${stated}, but this deployment serves ${origin}. Open the ` +
          `settings page on ${origin} and submit it from there. If those ` +
          `two look identical, compare them character by character: a ` +
          `trailing slash, http instead of https, or a stale APP_BASE_URL ` +
          `all land here. An origin of "null" means the page was framed or ` +
          `an extension stripped the header, not that the host is wrong.`,
      ),
    );
    return;
  }

  const session = openSession(parseCookies(req)[SESSION_COOKIE]);

  if (!session) {
    redirect(res, '/api/settings');
    return;
  }

  let form: Record<string, string>;

  try {
    form = await readForm(req);
  } catch {
    sendHtml(res, 413, errorPage('That request was too large.'));
    return;
  }

  const installationId = Number(form.installation_id);

  if (!Number.isInteger(installationId) || installationId <= 0) {
    sendHtml(res, 400, errorPage('Missing installation.'));
    return;
  }

  try {
    // Authorization is asked of GitHub on every write. The form field is
    // attacker-controlled, so being signed in is not enough on its own.
    if (!(await mayConfigure(session, installationId))) {
      redirect(res, '/api/settings?notice=forbidden');
      return;
    }

    if (form.action === 'remove') {
      await deleteApiKey(installationId);
      redirect(res, '/api/settings?notice=removed');
      return;
    }

    const apiKey = (form.api_key ?? '').trim();

    if (apiKey !== '') {
      if (!looksLikeApiKey(apiKey)) {
        redirect(res, '/api/settings?notice=invalid');
        return;
      }

      await putApiKey(installationId, apiKey);
    }

    await putOptions(installationId, {
      maxPatchLength: parseMaxPatchLength(form.max_patch_length),
      ignore: normalizeIgnore(form.ignore),
    });

    redirect(res, '/api/settings?notice=saved');
  } catch (error) {
    // Log the failure, never the submitted key.
    console.error(
      `saving settings for installation ${installationId} failed`,
      describeError(error),
    );
    redirect(res, '/api/settings?notice=failed');
  }
}
