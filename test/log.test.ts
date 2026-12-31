import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';

import { Octokit } from '@octokit/core';
import nock from 'nock';

import { describeError } from '../src/log';

/**
 * Keeping the privacy policy true.
 *
 * /api/privacy states that logs do not record diffs, review text or keys.
 * That was false when the page was written: `console.error('...', e)` on an
 * Octokit error prints `e.request.body`, which for a review comment is the
 * review itself. Found by a reviewer on PR #10, after the tests here checked
 * the page against the database schema but not against the logging.
 */
describe('describing an error for the log', () => {
  const failingRequest = async (): Promise<unknown> => {
    nock('https://api.github.com')
      .post('/repos/o/r/pulls/1/comments')
      .reply(422, { message: 'line must be part of the diff' });

    try {
      await new Octokit({ auth: 'fake-token' }).request(
        'POST /repos/{owner}/{repo}/pulls/{pull_number}/comments',
        {
          owner: 'o',
          repo: 'r',
          pull_number: 1,
          commit_id: 'sha',
          path: 'src/a.ts',
          line: 3,
          side: 'RIGHT',
          body: 'SENSITIVE-REVIEW-TEXT: this has an off-by-one',
        },
      );
    } catch (error) {
      return error;
    }

    throw new Error('the mocked request was expected to fail');
  };

  afterEach(() => {
    nock.cleanAll();
  });

  test('the raw error really does carry the review text', async () => {
    // The premise of this whole module. If Octokit ever stops attaching the
    // request body, this test fails and the redaction can be reconsidered -
    // better than it quietly becoming unnecessary and nobody knowing.
    expect(inspect(await failingRequest(), { depth: 8 })).toContain(
      'SENSITIVE-REVIEW-TEXT',
    );
  });

  test('the described error does not', async () => {
    expect(describeError(await failingRequest())).not.toContain(
      'SENSITIVE-REVIEW-TEXT',
    );
  });

  test('but still says what an operator needs to place the failure', async () => {
    const described = describeError(await failingRequest());

    expect(described).toContain('line must be part of the diff');
    expect(described).toContain('status 422');
    expect(described).toContain(
      'POST https://api.github.com/repos/o/r/pulls/1/comments',
    );
    // Stack frames are code locations, not data, and dropping them would make
    // a genuine bug much harder to place.
    expect(described).toMatch(/\n\s+at /);
  });

  test('a plain error keeps its message and stack', () => {
    const described = describeError(new Error('something broke'));

    expect(described).toContain('something broke');
    expect(described).toMatch(/\n\s+at /);
  });

  test('a thrown non-error is still printable', () => {
    expect(describeError('just a string')).toBe('just a string');
    expect(describeError(undefined)).toBe('undefined');
  });
});

/**
 * The structural check that would have caught the leak.
 *
 * Any new `console.error('...', e)` reintroduces it, and no test of a single
 * module would notice. This one reads the source.
 */
describe('no source file logs a raw caught error', () => {
  const sources = [
    'src/bot.ts',
    'src/store.ts',
    'src/github-auth.ts',
    'api/auth/callback.ts',
    'api/settings/index.ts',
    'api/settings/key.ts',
  ];

  test.each(sources)('%s passes errors through describeError', (file) => {
    const text = readFileSync(file, 'utf8');

    // A console call whose final argument is a bare identifier that looks
    // like a caught error. Deliberately narrow: it is meant to catch the
    // `console.error('...', e)` shape, not to parse TypeScript.
    const raw = [
      ...text.matchAll(/console\.(?:error|warn|log|info)\([^)]*?,\s*(e|error|err)\s*,?\s*\)/gs),
    ];

    expect(raw.map((match) => match[0].slice(0, 80))).toEqual([]);
  });

  test('the guard itself catches the shape it is meant to', () => {
    // Without this, a regex that silently stopped matching would let every
    // test above pass on nothing - the trap that has bitten this suite
    // before.
    const offending = "  console.error(`review ${file.filename} failed`, e);";
    const found = [
      ...offending.matchAll(/console\.(?:error|warn|log|info)\([^)]*?,\s*(e|error|err)\s*,?\s*\)/gs),
    ];

    expect(found).toHaveLength(1);
  });
});
