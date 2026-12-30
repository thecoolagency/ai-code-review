/**
 * One reading of APP_BASE_URL, shared by the code that uses it and the
 * preflight that checks it.
 *
 * These were two implementations of one rule: parseOrigin in src/http.ts
 * decided whether a configured value was usable, and originFault in
 * src/config-check.ts decided what to say about it. Nothing kept them in
 * step, so the preflight could promise a value would work after http.ts had
 * already rejected it, or stay silent about one it refused. A reviewer
 * flagged the drift on PR #8 and it went unfixed; the same duplication then
 * produced a real bug in the settings form, where the page guessed the
 * ignore-list fallback instead of asking the code that decides.
 *
 * The verdict is a discriminated union on purpose. Adding a case here fails
 * to compile until both callers handle it, which is the property that keeps
 * them from drifting again.
 */
export type OriginVerdict =
  /** A plain origin, usable as it stands. */
  | { kind: 'ok'; origin: string }
  /**
   * Usable, but it carried a path, query or fragment that URL.origin drops.
   * Reported as a warning rather than an error because the value still
   * works; serving the App under a subpath is what is unsupported.
   */
  | { kind: 'extra-path'; origin: string }
  /** Not a URL at all. hasScheme distinguishes a typo from a bare host. */
  | { kind: 'not-a-url'; hasScheme: boolean }
  /** A URL, but not one a browser would send an Origin header for. */
  | { kind: 'bad-scheme'; scheme: string }
  /**
   * Credentials before the host. Rejected rather than normalized away:
   * "https://trusted.example@attacker.example" reads as trusted.example to a
   * human and resolves to attacker.example, and nobody writes that on
   * purpose.
   */
  | { kind: 'credentials'; host: string };

/**
 * Classify a configured origin.
 *
 * URL.origin does the normalizing: it drops a path, query or fragment, folds
 * the host's case, and removes a default port, so a value compared against a
 * browser's Origin header is in the same shape the browser sends.
 */
export const readOrigin = (value: string): OriginVerdict => {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return { kind: 'not-a-url', hasScheme: value.includes('://') };
  }

  // http is allowed because the integration suite and local development run
  // against http://127.0.0.1. Production is https by virtue of the Secure
  // cookies, which a browser will not send back over http anyway.
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { kind: 'bad-scheme', scheme: url.protocol.replace(':', '') };
  }

  if (url.username !== '' || url.password !== '') {
    return { kind: 'credentials', host: url.host };
  }

  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    return { kind: 'extra-path', origin: url.origin };
  }

  return { kind: 'ok', origin: url.origin };
};

/**
 * The origin to use, or null when the value cannot serve as one.
 *
 * Null here and an error from the preflight are the same set of inputs, by
 * construction: both come from this one classifier.
 */
export const usableOrigin = (value: string): string | null => {
  const verdict = readOrigin(value);

  return verdict.kind === 'ok' || verdict.kind === 'extra-path'
    ? verdict.origin
    : null;
};
