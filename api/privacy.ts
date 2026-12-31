import type { IncomingMessage, ServerResponse } from 'node:http';

import { sendHtml } from '../src/http.js';
import { privacyPage } from '../src/policy-pages.js';

/**
 * The privacy policy, at a stable public URL.
 *
 * A GitHub Marketplace listing requires one, and requires it to be reachable
 * without signing in — so this route deliberately performs no session check.
 */
export default function handler(
  _req: IncomingMessage,
  res: ServerResponse,
): void {
  sendHtml(res, 200, privacyPage());
}
