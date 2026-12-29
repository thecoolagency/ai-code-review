/// <reference types="node" />
/// <reference types="pino-http" />
import type { IncomingMessage, ServerResponse } from 'node:http';
export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
