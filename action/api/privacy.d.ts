/// <reference types="node" />
/// <reference types="pino-http" />
import type { IncomingMessage, ServerResponse } from 'node:http';
/**
 * The privacy policy, at a stable public URL.
 *
 * A GitHub Marketplace listing requires one, and requires it to be reachable
 * without signing in — so this route deliberately performs no session check.
 */
export default function handler(_req: IncomingMessage, res: ServerResponse): void;
