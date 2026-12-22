/// <reference types="node" />
/// <reference types="pino-http" />
import type { IncomingMessage, ServerResponse } from 'node:http';
/** Completes the OAuth flow and establishes the session cookie. */
export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
