/// <reference types="node" />
/// <reference types="pino-http" />
import type { IncomingMessage, ServerResponse } from 'node:http';
/** Starts the user-to-server OAuth flow for the settings page. */
export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
