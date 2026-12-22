/// <reference types="node" />
/// <reference types="pino-http" />
import type { IncomingMessage, ServerResponse } from 'node:http';
/** The settings page: one card per installation the user administers. */
export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
