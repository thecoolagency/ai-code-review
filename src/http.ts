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

/**
 * An absolute http or https origin, or null when the value is not one.
 *
 * APP_BASE_URL used to be taken at face value with only a trailing slash
 * stripped, which let a plausible-looking value break sign-in in two ways at
 * once and explain neither. "example.com" has no scheme, so the redirect_uri
 * built from it is not a URL and GitHub answers "The redirect_uri is not
 * associated with this application"; meanwhile api/settings/key.ts compares
 * the browser's Origin against it, and an Origin always carries a scheme, so
 * every save is rejected as cross-site. Both of those were hit for real
 * during the first deployment, from a different cause, and cost an evening
 * to track down — the preflight is the right place to catch the configured
 * form of them.
 *
 * URL.origin does the normalizing: it drops a path, query or fragment, folds
 * the host's case, and removes a default port, so the value compared against
 * a browser's Origin is in the same shape the browser sends.
 *
 * Credentials are rejected rather than normalized away.
 * "https://trusted.example@attacker.example" reads as trusted.example to a
 * human and resolves to attacker.example, and nobody writes that on purpose.
 */
const parseOrigin = (value: string): string | null => {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }

  // http is allowed because the integration suite and local development run
  // against http://127.0.0.1. Production is https by virtue of the Secure
  // cookies, which a browser will not send back over http anyway.
  if (url.username !== '' || url.password !== '') {
    return null;
  }

  return url.origin;
};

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
export const configuredOrigin = (): string | null => {
  const configured = process.env.APP_BASE_URL?.trim();

  if (configured) {
    return parseOrigin(configured);
  }

  // Vercel exposes two hostnames and only one of them is usable here.
  //
  // VERCEL_URL is "the domain name of the generated deployment URL", so it is
  // different for every deployment and for every preview. An OAuth redirect
  // built from it can never match the one Callback URL registered on the App,
  // and a settings link built from it points customers at a deployment that
  // will not be current for long. The docs also note it cannot be used
  // alongside Standard Deployment Protection. Preferring it was a real bug;
  // raised on PR #6.
  //
  // VERCEL_PROJECT_PRODUCTION_URL is "a production domain name of the
  // project ... always set, even in preview deployments" — the shortest
  // production custom domain, or the vercel.app one if there is no custom
  // domain. That is stable across deployments, which is what both uses need.
  //
  // It does not follow that a sign-in started on a preview completes against
  // production, which is what this comment claimed until now. serializeCookie
  // sets no Domain attribute, so the OAuth state cookie is host-only: one
  // written on a preview host is never sent to the production host, and the
  // callback would find no state to compare against. /api/auth/login
  // therefore refuses a request whose Host is not this origin, with a 400
  // naming the origin to sign in from, rather than spending the round trip to
  // fail at the callback. Retracted on PR #6; the claim was wrong when it was
  // written, not made wrong by a later change.
  //
  // Neither carries a scheme. VERCEL_URL stays as a last resort for a
  // deployment where the project production URL is not exposed at all.
  const vercelHost =
    process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;

  return vercelHost ? `https://${vercelHost}` : null;
};

/**
 * The deployment's own origin, falling back to the request's Host header.
 *
 * The fallback is a convenience for building links on a deployment behind a
 * single trusted proxy, and it trusts the caller. Anywhere that must not —
 * the OAuth entry point above all — calls configuredOrigin and handles null
 * itself rather than accepting a host the caller chose.
 */
export const baseUrl = (req: IncomingMessage): string => {
  const configured = configuredOrigin();

  if (configured !== null) {
    return configured;
  }

  const host = req.headers.host ?? 'localhost:3000';
  return `https://${host}`;
};

const MAX_BODY_BYTES = 64 * 1024;

/**
 * A body the host already parsed, if there is one.
 *
 * Returns undefined when the handler should read the stream itself. Accessing
 * `req.body` is deliberately guarded: on Vercel it is a getter that throws on
 * a malformed payload, and a throw here would be reported as a server fault
 * rather than the bad request it is.
 */
const preparsedBody = (
  req: IncomingMessage,
): Record<string, string> | undefined => {
  let body: unknown;

  try {
    body = (req as IncomingMessage & { body?: unknown }).body;
  } catch {
    return {};
  }

  if (body === undefined || body === null) {
    return undefined;
  }

  // An array is a decoded body, just not one that can be a form. Refuse it
  // here rather than letting it fall through to the stream read, which the
  // host has already consumed: Object.entries(['a']) yields [['0', 'a']], so
  // walking it would invent a form of numeric keys.
  if (Array.isArray(body)) {
    return {};
  }

  // Already decoded into fields.
  if (typeof body === 'object' && !Buffer.isBuffer(body)) {
    const form: Record<string, string> = {};

    for (const [key, value] of Object.entries(
      body as Record<string, unknown>,
    )) {
      if (typeof value === 'string') {
        form[key] = value;
      } else if (typeof value === 'number' || typeof value === 'boolean') {
        form[key] = String(value);
      }
      // Anything else (arrays, nested objects) is not a form field this app
      // accepts, so it is dropped rather than coerced into a misleading value.
    }

    return form;
  }

  // Handed over as raw text or bytes: decode it as a form body.
  if (typeof body === 'string') {
    return toForm(new URLSearchParams(body));
  }

  if (Buffer.isBuffer(body)) {
    return toForm(new URLSearchParams(body.toString('utf8')));
  }

  return undefined;
};

/**
 * Collapse parsed query pairs into fields, dropping any name that appears more
 * than once.
 *
 * A repeated name is ambiguous, and silently taking the last would disagree
 * with the host-parsed path, which drops an array outright: the same body
 * would mean different things depending on whether the platform pre-parsed it.
 * Dropping is the safer of the two to make uniform, since a handler reading a
 * missing field refuses the request, while one reading an attacker-chosen
 * value proceeds.
 */
const toForm = (params: URLSearchParams): Record<string, string> => {
  const form: Record<string, string> = {};

  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);

    if (values.length === 1) {
      form[key] = values[0];
    }
  }

  return form;
};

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
export const readForm = async (
  req: IncomingMessage,
): Promise<Record<string, string>> => {
  const parsed = preparsedBody(req);

  if (parsed !== undefined) {
    return parsed;
  }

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

  return toForm(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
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
  // same-origin, NOT no-referrer. Per Fetch, a request whose referrer policy
  // is no-referrer has its Origin header serialized as "null" — including a
  // plain same-origin form POST. api/settings/key.ts compares Origin against
  // this deployment's origin, so no-referrer made every save fail as a
  // cross-site request, on every browser, for every customer. Measured in
  // Chromium while debugging the first real sign-in: no-referrer sent
  // "Origin: null"; same-origin sent the real origin.
  //
  // same-origin keeps the privacy property that mattered. The referrer is
  // sent only to this origin and never to another, so following the sign-in
  // form to github.com still leaks nothing, exactly as before.
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.end(html);
};
