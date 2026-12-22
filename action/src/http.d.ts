import type { IncomingMessage, ServerResponse } from 'node:http';
/** Small helpers shared by the settings routes under api/. */
export type Cookie = {
    name: string;
    value: string;
    maxAge?: number;
    httpOnly?: boolean;
    sameSite?: 'Lax' | 'Strict' | 'None';
    path?: string;
};
export declare const parseCookies: (req: IncomingMessage) => Record<string, string>;
export declare const serializeCookie: (cookie: Cookie) => string;
export declare const setCookie: (res: ServerResponse, cookie: Cookie) => void;
export declare const clearCookie: (res: ServerResponse, name: string) => void;
/** The deployment's own origin, used to build OAuth redirect URLs. */
export declare const baseUrl: (req: IncomingMessage) => string;
/** Read a form-encoded body into key/value pairs. */
export declare const readForm: (req: IncomingMessage) => Promise<Record<string, string>>;
/**
 * Escape text for interpolation into HTML. Account logins come from GitHub
 * but are still rendered into a page, so they go through this.
 */
export declare const escapeHtml: (value: string) => string;
export declare const redirect: (res: ServerResponse, location: string) => void;
export declare const sendHtml: (res: ServerResponse, status: number, html: string) => void;
