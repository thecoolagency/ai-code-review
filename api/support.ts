import type { IncomingMessage, ServerResponse } from 'node:http';

import { sendHtml } from '../src/http.js';
import { supportPage } from '../src/policy-pages.js';

/**
 * The support page, at a stable public URL.
 *
 * A GitHub Marketplace listing requires a support URL, and someone who
 * cannot sign in is exactly the person most likely to need it, so this route
 * deliberately performs no session check.
 */
export default function handler(
  _req: IncomingMessage,
  res: ServerResponse,
): void {
  sendHtml(res, 200, supportPage());
}
