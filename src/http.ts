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

export const parseCookies = (req: IncomingMessage): Record<string, string> => {
  const header = req.headers.cookie;

  if (!header) {
    return {};
  }

  return header.split(';').reduce<Record<string, string>>((acc, part) => {
    const index = part.indexOf('=');

    if (index > 0) {
      const name = part.slice(0, index).trim();
      try {
        acc[name] = decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        // A malformed cookie is ignored rather than failing the request.
      }
    }

    return acc;
  }, {});
};

export const serializeCookie = (cookie: Cookie): string => {
  const parts = [`${cookie.name}=${encodeURIComponent(cookie.value)}`];

  parts.push(`Path=${cookie.path ?? '/'}`);

  if (cookie.maxAge !== undefined) {
    parts.push(`Max-Age=${cookie.maxAge}`);
  }

  if (cookie.httpOnly !== false) {
    parts.push('HttpOnly');
  }

  parts.push(`SameSite=${cookie.sameSite ?? 'Lax'}`);

  // Always Secure. Everything here runs over HTTPS; a cookie carrying a
  // GitHub user token must never travel in the clear.
  parts.push('Secure');

  return parts.join('; ');
};

export const setCookie = (res: ServerResponse, cookie: Cookie): void => {
  const existing = res.getHeader('Set-Cookie');
  const serialized = serializeCookie(cookie);

  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, serialized]);
  } else if (typeof existing === 'string') {
    res.setHeader('Set-Cookie', [existing, serialized]);
  } else {
    res.setHeader('Set-Cookie', serialized);
  }
};

export const clearCookie = (res: ServerResponse, name: string): void =>
  setCookie(res, { name, value: '', maxAge: 0 });

/** The deployment's own origin, used to build OAuth redirect URLs. */
export const baseUrl = (req: IncomingMessage): string => {
  const configured = process.env.APP_BASE_URL;

  if (configured) {
    return configured.replace(/\/$/, '');
  }

  // Vercel sets VERCEL_URL to the deployment host without a scheme.
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }

  const host = req.headers.host ?? 'localhost:3000';
  return `https://${host}`;
};

const MAX_BODY_BYTES = 64 * 1024;

/** Read a form-encoded body into key/value pairs. */
export const readForm = async (
  req: IncomingMessage,
): Promise<Record<string, string>> => {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;

    if (total > MAX_BODY_BYTES) {
      throw new Error('request body too large');
    }

    chunks.push(buf);
  }

  const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  const form: Record<string, string> = {};

  for (const [key, value] of params) {
    form[key] = value;
  }

  return form;
};

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escape text for interpolation into HTML. Account logins come from GitHub
 * but are still rendered into a page, so they go through this.
 */
export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => ESCAPES[char]);

export const redirect = (res: ServerResponse, location: string): void => {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.end();
};

export const sendHtml = (
  res: ServerResponse,
  status: number,
  html: string,
): void => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // The settings page shows whether a key is set; never let it be cached.
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.end(html);
};
