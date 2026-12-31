import nock from 'nock';
import fs from 'fs';
import path from 'path';
import { Probot, ProbotOctokit } from 'probot';

const mockCodeReview = jest.fn();

jest.mock('../src/chat', () => ({
  Chat: jest.fn().mockImplementation(() => ({
    codeReview: mockCodeReview,
  })),
}));

import { robot } from '../src/bot';
import payload from './fixtures/pull_request.opened.json';

const privateKey = fs.readFileSync(
  path.join(__dirname, 'fixtures/mock-cert.pem'),
  'utf-8'
);

const PATCH = [
  '@@ -1,3 +1,4 @@',
  ' line one',
  '+line two',
  ' line three',
].join('\n');

const compareResponse = {
  commits: [{ sha: 'head-sha' }],
  files: [
    {
      filename: 'src/example.ts',
      status: 'modified',
      patch: PATCH,
    },
  ],
};

const mockAccessToken = () =>
  nock('https://api.github.com')
    .post('/app/installations/2/access_tokens')
    .reply(200, {
      token: 'test',
      permissions: { pull_requests: 'write' },
    });

const mockCompare = (response: object = compareResponse) =>
  nock('https://api.github.com')
    .get('/repos/hiimbex/testing-things/compare/base-sha...head-sha')
    .reply(200, response);

/** Put a variable back as it was found, absent included. */
const restoreEnv = (name: string, value: string | undefined): void => {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
};

describe('code review bot', () => {
  let probot: Probot;
  let realDatabaseUrl: string | undefined;

  beforeEach(() => {
    nock.disableNetConnect();

    // These cases cover single-tenant behaviour, where OPENAI_API_KEY is the
    // key a review uses. An ambient DATABASE_URL puts the bot in multi-tenant
    // mode, where the shared key is refused on purpose, so anyone who had one
    // exported — which is everyone who has just run the integration checks —
    // saw four failures here for a reason unrelated to the code.
    realDatabaseUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;

    process.env.OPENAI_API_KEY = 'test-key';
    delete process.env.TARGET_LABEL;
    delete process.env.IGNORE;

    mockCodeReview.mockReset();
    mockCodeReview.mockResolvedValue('Looks good to me!');

    probot = new Probot({
      appId: 123,
      privateKey,
      Octokit: ProbotOctokit.defaults({
        retry: { enabled: false },
        throttle: { enabled: false },
      }),
    });
    probot.load(robot);
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
    delete process.env.OPENAI_API_KEY;
    delete process.env.TARGET_LABEL;
    delete process.env.IGNORE;
    restoreEnv('DATABASE_URL', realDatabaseUrl);
  });

  test('posts a review comment for a changed file on pull_request.opened', async () => {
    mockAccessToken();
    mockCompare();

    const commentMock = nock('https://api.github.com')
      .post(
        '/repos/hiimbex/testing-things/pulls/1/comments',
        (body: any) => {
          expect(body).toMatchObject({
            path: 'src/example.ts',
            body: 'Looks good to me!',
            commit_id: 'head-sha',
            // PATCH adds a single line at post-image line 2.
            line: 2,
            side: 'RIGHT',
          });
          expect(body).not.toHaveProperty('position');
          return true;
        }
      )
      .reply(200);

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(commentMock.pendingMocks()).toStrictEqual([]);
    expect(mockCodeReview).toHaveBeenCalledWith(PATCH);
  });

  test('falls back to a PR comment when the patch has no anchorable line', async () => {
    const deletionOnly = ['@@ -1,2 +0,0 @@', '-gone one', '-gone two'].join(
      '\n'
    );

    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        {
          filename: 'src/example.ts',
          status: 'modified',
          patch: deletionOnly,
        },
      ],
    });

    const issueCommentMock = nock('https://api.github.com')
      .post('/repos/hiimbex/testing-things/issues/1/comments', (body: any) => {
        expect(body.body).toContain('src/example.ts');
        expect(body.body).toContain('Looks good to me!');
        return true;
      })
      .reply(200);

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(issueCommentMock.pendingMocks()).toStrictEqual([]);
  });

  test('falls back to a PR comment when the anchored comment is rejected', async () => {
    mockAccessToken();
    mockCompare();

    const rejectedMock = nock('https://api.github.com')
      .post('/repos/hiimbex/testing-things/pulls/1/comments')
      .reply(422, { message: 'line must be part of the diff' });

    const issueCommentMock = nock('https://api.github.com')
      .post('/repos/hiimbex/testing-things/issues/1/comments', (body: any) => {
        expect(body.body).toContain('Looks good to me!');
        return true;
      })
      .reply(200);

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(rejectedMock.pendingMocks()).toStrictEqual([]);
    expect(issueCommentMock.pendingMocks()).toStrictEqual([]);
  });

  test('skips files listed in IGNORE on pull_request.opened', async () => {
    process.env.IGNORE = 'src/example.ts';

    mockAccessToken();
    mockCompare();

    // No comment endpoint mocked: any attempt to post would throw via nock.
    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  /**
   * Generated output is the worst thing a review can be spent on: large
   * enough to crowd out real changes, not written by hand, and replaced
   * wholesale by the next build. This repository watched the bot review its
   * own 7.8 MB committed bundle and post findings about it.
   */
  test('a dist/ file is skipped when nothing is configured', async () => {
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'dist/index.js', status: 'modified', patch: PATCH },
      ],
    });

    // No comment endpoint mocked: any attempt to post would throw via nock.
    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('a lockfile is skipped when nothing is configured', async () => {
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'package-lock.json', status: 'modified', patch: PATCH },
      ],
    });

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  // The default must not reach past its own entries: a path that merely
  // starts with the same letters is a different file.
  test('the default does not skip a source file with a similar name', async () => {
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'distribution/notes.ts', status: 'modified', patch: PATCH },
      ],
    });
    nock('https://api.github.com')
      .post(/\/repos\/hiimbex\/testing-things\/pulls\/1\/comments/)
      .reply(200, {});

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).toHaveBeenCalled();
  });

  /**
   * These two tests asserted the opposite until the entries became
   * segment-matched: the default was anchored to the repository root, so a
   * monorepo's packages/web/dist/ was reviewed in full while the list
   * appeared to be configured. That was the limit worth removing rather than
   * documenting, since a monorepo is where committed build output does the
   * most damage to a review budget.
   */
  test('the default covers a nested dist/, not only the root one', async () => {
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'packages/web/dist/app.js', status: 'modified', patch: PATCH },
      ],
    });

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('the default covers a nested lockfile', async () => {
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'frontend/package-lock.json', status: 'modified', patch: PATCH },
      ],
    });

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  /**
   * The escape hatch for someone who means the top-level directory only. No
   * path in a repository starts with `/`, so no list that already worked can
   * have used this form.
   */
  test('a leading slash anchors an entry to the repository root', async () => {
    process.env.IGNORE = '/dist/';
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'packages/web/dist/app.js', status: 'modified', patch: PATCH },
      ],
    });
    nock('https://api.github.com')
      .post(/\/repos\/hiimbex\/testing-things\/pulls\/1\/comments/)
      .reply(200, {});

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).toHaveBeenCalled();
  });

  /**
   * Matching is on segment boundaries, not a bare substring. A directory
   * whose name merely starts with an entry, or a file whose name merely ends
   * with one, must still be reviewed - the mistake a naive `includes` would
   * make, and the reason the old root-anchored form was safe.
   */
  test.each([
    'distribution/notes.ts',
    'mydist/app.js',
    'my-package-lock.json',
  ])('%s is reviewed, not caught by a near-miss entry', async (filename) => {
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [{ filename, status: 'modified', patch: PATCH }],
    });
    nock('https://api.github.com')
      .post(/\/repos\/hiimbex\/testing-things\/pulls\/1\/comments/)
      .reply(200, {});

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).toHaveBeenCalled();
  });

  /**
   * A blank IGNORE is treated as unset and falls back to the default rather
   * than meaning "skip nothing". That is this code's choice, not a platform
   * limit - `''` and undefined are distinguishable, and `||` conflates
   * them. Only a saved empty
   * list carries that meaning, which needs the store and so is asserted in
   * key-resolution.test.ts rather than here. Both halves are tested because
   * the asymmetry should be deliberate, not an accident of `||`.
   */
  test('an empty IGNORE falls back to the default', async () => {
    process.env.IGNORE = '   ';

    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'dist/index.js', status: 'modified', patch: PATCH },
      ],
    });

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  /**
   * The asymmetry a reviewer raised on PR #9: saved settings can say "review
   * everything" by storing an empty string, but an environment variable
   * cannot, because blank and unset are indistinguishable through `||`. The
   * sentinel is how a container or CI deployment says it.
   *
   * `nothing` is in the set and `everything` deliberately is not: see the
   * test below for why.
   */
  test.each(['none', 'off', 'nothing', 'NONE', '  none  '])(
    'IGNORE=%s reviews generated output that the default would skip',
    async (sentinel) => {
      process.env.IGNORE = sentinel;
      mockAccessToken();
      mockCompare({
        commits: [{ sha: 'head-sha' }],
        files: [{ filename: 'dist/index.js', status: 'modified', patch: PATCH }],
      });
      nock('https://api.github.com')
        .post(/\/repos\/hiimbex\/testing-things\/pulls\/1\/comments/)
        .reply(200, {});

      await probot.receive({ name: 'pull_request', payload } as any);

      expect(mockCodeReview).toHaveBeenCalled();
    },
  );

  test('a sentinel is a whole value, not a path that happens to be named none', async () => {
    // "none/" is a directory called none, so it must still be read as a list.
    process.env.IGNORE = 'none/';
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [{ filename: 'none/index.js', status: 'modified', patch: PATCH }],
    });

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('everything is a path, not a sentinel, because it reads backwards', async () => {
    // It was a sentinel until a reviewer pointed out that in a variable
    // called IGNORE, "everything" reads as "ignore everything" while doing
    // the exact opposite - the one value in the set whose plain reading was
    // inverted, and the expensive way round to be wrong.
    //
    // Note what this test does NOT do. Pointing it at dist/ would pass either
    // way: as a sentinel nothing is skipped, and as a one-entry list nothing
    // matches dist/ either, so both review it. The only way to tell them
    // apart is a file the literal entry actually matches.
    process.env.IGNORE = 'everything';
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [{ filename: 'everything', status: 'modified', patch: PATCH }],
    });

    await probot.receive({ name: 'pull_request', payload } as any);

    // Skipped: 'everything' is an ordinary entry matching a file of that name.
    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('a stray IGNORE is read as a list, which is not the same as opting out', async () => {
    // The honest limit of the sentinel: it makes "review everything" sayable,
    // it does not make mistakes detectable. A list is newline-separated, so a
    // lone comma is one entry that matches nothing, and a list matching
    // nothing reviews everything - exactly as a typo'd path always did. Only
    // blank is held back from counting as a decision.
    process.env.IGNORE = ',';
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [{ filename: 'dist/index.js', status: 'modified', patch: PATCH }],
    });
    nock('https://api.github.com')
      .post(/\/repos\/hiimbex\/testing-things\/pulls\/1\/comments/)
      .reply(200, {});

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).toHaveBeenCalled();
  });

  /**
   * Every other case here sends a single file, so an implementation that
   * bailed out of the whole pull request on meeting one ignored file would
   * pass them all. This sends both kinds at once and checks that the
   * reviewed one still gets through.
   */
  test('an ignored file does not suppress its unignored neighbour', async () => {
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'dist/index.js', status: 'modified', patch: PATCH },
        { filename: 'src/app.ts', status: 'modified', patch: PATCH },
      ],
    });
    nock('https://api.github.com')
      .post(/\/repos\/hiimbex\/testing-things\/pulls\/1\/comments/)
      .reply(200, {});

    await probot.receive({ name: 'pull_request', payload } as any);

    // Exactly once: the neighbour, and not the ignored file as well.
    expect(mockCodeReview).toHaveBeenCalledTimes(1);
  });

  /**
   * An explicit list replaces the default rather than adding to it, so an
   * installation that wants its generated output reviewed can say so. If the
   * two were unioned instead, there would be no way back.
   */
  test('an explicit IGNORE replaces the default instead of adding to it', async () => {
    process.env.IGNORE = 'docs/';

    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'dist/index.js', status: 'modified', patch: PATCH },
      ],
    });
    nock('https://api.github.com')
      .post(/\/repos\/hiimbex\/testing-things\/pulls\/1\/comments/)
      .reply(200, {});

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).toHaveBeenCalled();
  });

  test('skips removed files', async () => {
    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'src/gone.ts', status: 'removed', patch: PATCH },
      ],
    });

    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('does nothing when TARGET_LABEL is set and PR is unlabeled', async () => {
    process.env.TARGET_LABEL = 'ai-review';

    mockAccessToken();

    // No compare or comment endpoints mocked: reaching them would fail.
    await probot.receive({ name: 'pull_request', payload } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('reviews when TARGET_LABEL is set and PR has the label', async () => {
    process.env.TARGET_LABEL = 'ai-review';

    const labeledPayload = JSON.parse(JSON.stringify(payload));
    labeledPayload.pull_request.labels = [{ name: 'ai-review' }];

    mockAccessToken();
    mockCompare();

    const commentMock = nock('https://api.github.com')
      .post('/repos/hiimbex/testing-things/pulls/1/comments')
      .reply(200);

    await probot.receive({
      name: 'pull_request',
      payload: labeledPayload,
    } as any);

    expect(commentMock.pendingMocks()).toStrictEqual([]);
  });

  test('does nothing for draft pull requests', async () => {
    const draftPayload = JSON.parse(JSON.stringify(payload));
    draftPayload.pull_request.draft = true;

    mockAccessToken();

    await probot.receive({
      name: 'pull_request',
      payload: draftPayload,
    } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });
});
