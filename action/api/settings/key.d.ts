/// <reference types="node" />
/// <reference types="pino-http" />
import type { IncomingMessage, ServerResponse } from 'node:http';
/** Saves or removes the key and options for one installation. */
export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
