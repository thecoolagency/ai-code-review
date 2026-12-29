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
/**
 * The origin this deployment was configured to serve from, or null when
 * nothing configures one.
 *
 * Separate from baseUrl because the difference is load-bearing at the OAuth
 * entry point. A configured origin is a fact about the deployment; one
 * derived from the request's Host header is a claim made by whoever sent the
 * request. /api/auth/login compares the arriving Host against the canonical
 * origin, so taking that origin from baseUrl made the comparison circular:
 * with nothing configured, an arbitrary Host became the canonical origin and
 * matched itself, and the check it is there to perform did nothing. Measured
 * on PR #6 — the redirect_uri came back built from the supplied Host.
 *
 * Trimmed, because APP_BASE_URL=" " is truthy and would otherwise be treated
 * as a configured origin. config-check already treats it as unset.
 */
export declare const configuredOrigin: () => string | null;
/**
 * The deployment's own origin, falling back to the request's Host header.
 *
 * The fallback is a convenience for building links on a deployment behind a
 * single trusted proxy, and it trusts the caller. Anywhere that must not —
 * the OAuth entry point above all — calls configuredOrigin and handles null
 * itself rather than accepting a host the caller chose.
 */
export declare const baseUrl: (req: IncomingMessage) => string;
/**
 * Read a form-encoded body into key/value pairs.
 *
 * Some hosts parse the body before the handler runs and expose it as
 * `req.body` — Vercel's Node.js runtime does this for
 * `application/x-www-form-urlencoded` unless the function opts out. That
 * consumes the stream, so iterating `req` there yields nothing and every
 * submission would look empty. Prefer an already-parsed body, and fall back
 * to reading the stream on a plain Node server or in a test.
 */
export declare const readForm: (req: IncomingMessage) => Promise<Record<string, string>>;
/**
 * Escape text for interpolation into HTML. Account logins come from GitHub
 * but are still rendered into a page, so they go through this.
 */
export declare const escapeHtml: (value: string) => string;
export declare const redirect: (res: ServerResponse, location: string) => void;
export declare const sendHtml: (res: ServerResponse, status: number, html: string) => void;
