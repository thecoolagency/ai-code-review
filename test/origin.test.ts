import { configProblems } from '../src/config-check';
import { readOrigin, usableOrigin } from '../src/origin';

/**
 * The shared reading of APP_BASE_URL.
 *
 * src/http.ts and src/config-check.ts used to decide separately whether a
 * configured origin was usable, so nothing stopped the preflight promising a
 * value would work after http.ts had already rejected it. They now call
 * readOrigin. The type makes a missing case fail to compile; the agreement
 * test at the bottom of this file makes a wrong case fail here.
 */
describe('reading a configured origin', () => {
  test('a plain origin passes through', () => {
    expect(readOrigin('https://example.com')).toEqual({
      kind: 'ok',
      origin: 'https://example.com',
    });
  });

  test('a bare host is not a URL, and says it has no scheme', () => {
    expect(readOrigin('example.com')).toEqual({
      kind: 'not-a-url',
      hasScheme: false,
    });
  });

  test('a scheme with no host is not a URL, and reports that it had one', () => {
    // The distinction is what lets the preflight say "is not a URL" rather
    // than "has no scheme", which would be misleading advice here.
    expect(readOrigin('https://')).toEqual({
      kind: 'not-a-url',
      hasScheme: true,
    });
    expect(readOrigin('https://exa mple.com')).toEqual({
      kind: 'not-a-url',
      hasScheme: true,
    });
  });

  test('a non-http scheme is named, so the message can quote it', () => {
    expect(readOrigin('ftp://example.com')).toEqual({
      kind: 'bad-scheme',
      scheme: 'ftp',
    });
    // Measured, not assumed: a misspelled scheme parses as a URL with that
    // scheme rather than failing, so it lands here and not in not-a-url.
    expect(readOrigin('htp://example.com')).toEqual({
      kind: 'bad-scheme',
      scheme: 'htp',
    });
  });

  test('credentials report the host the value really resolves to', () => {
    expect(readOrigin('https://trusted.example@attacker.example')).toEqual({
      kind: 'credentials',
      host: 'attacker.example',
    });
  });

  test('a path, query or fragment is usable but flagged', () => {
    expect(readOrigin('https://example.com/app?a=1#b')).toEqual({
      kind: 'extra-path',
      origin: 'https://example.com',
    });
  });

  test('host case and a default port are folded away', () => {
    expect(usableOrigin('https://EXAMPLE.com:443')).toBe('https://example.com');
  });

  test('http is allowed, because local development runs on it', () => {
    expect(usableOrigin('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
  });
});

/**
 * The property the split exists to guarantee.
 *
 * A value src/http.ts cannot use must be an error in the preflight, and a
 * value it can use must not be. Checked over the awkward cases rather than
 * asserted in prose, because prose is what drifted last time.
 */
describe('the preflight agrees with the code about every value', () => {
  const base = {
    DATABASE_URL: 'postgres://localhost/app',
    ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
    GITHUB_CLIENT_ID: 'Iv1.abc',
    GITHUB_CLIENT_SECRET: 'secret',
    APP_ID: '1',
    PRIVATE_KEY: 'key',
    WEBHOOK_SECRET: 'hook',
  };

  const candidates = [
    'https://example.com',
    'https://example.com/',
    'https://EXAMPLE.com:443',
    'http://127.0.0.1:3000',
    'https://example.com/app?a=1#b',
    'example.com',
    'htp://example.com',
    'ftp://example.com',
    'javascript:alert(1)',
    'https://trusted.example@attacker.example',
    'https://user:pw@example.com',
  ];

  test.each(candidates)('%s is refused by both or neither', (value) => {
    const usable = usableOrigin(value) !== null;
    const isError = configProblems({ ...base, APP_BASE_URL: value }).some(
      (problem) =>
        problem.variable === 'APP_BASE_URL' && problem.level === 'error',
    );

    expect(isError).toBe(!usable);
  });
});
