import nock from 'nock';
import fs from 'fs';
import path from 'path';
import { Probot, ProbotOctokit } from 'probot';

const mockCodeReview = jest.fn();
const MockChat = jest.fn();

jest.mock('../src/chat', () => ({
  Chat: MockChat.mockImplementation(() => ({ codeReview: mockCodeReview })),
}));

jest.mock('../src/store');

import { robot } from '../src/bot';
import * as store from '../src/store';
import payload from './fixtures/pull_request.opened.json';

const mockedStore = store as jest.Mocked<typeof store>;

const privateKey = fs.readFileSync(
  path.join(__dirname, 'fixtures/mock-cert.pem'),
  'utf-8',
);

const PATCH = ['@@ -1,3 +1,4 @@', ' line one', '+line two', ' line three'].join(
  '\n',
);

/** The installation the fixture payload belongs to. */
const INSTALLATION_ID = 2;

const compareResponse = {
  commits: [{ sha: 'head-sha' }],
  files: [{ filename: 'src/example.ts', status: 'modified', patch: PATCH }],
};

const mockAccessToken = () =>
  nock('https://api.github.com')
    .post(`/app/installations/${INSTALLATION_ID}/access_tokens`)
    .reply(200, { token: 'test', permissions: { pull_requests: 'write' } });

const mockCompare = (response: object = compareResponse) =>
  nock('https://api.github.com')
    .get('/repos/hiimbex/testing-things/compare/base-sha...head-sha')
    .reply(200, response);

const mockReviewComment = () =>
  nock('https://api.github.com')
    .post('/repos/hiimbex/testing-things/pulls/1/comments')
    .reply(200);

/** Captures the body of the issue comment the App posts, if it posts one. */
const captureIssueComment = () => {
  const seen: string[] = [];

  nock('https://api.github.com')
    .post('/repos/hiimbex/testing-things/issues/1/comments', (body: any) => {
      seen.push(body.body);
      return true;
    })
    .reply(200)
    .persist();

  return seen;
};

const settings = (overrides: Partial<store.InstallationSettings> = {}) => ({
  openaiApiKey: null,
  maxPatchLength: null,
  ignore: null,
  ...overrides,
});

describe('which OpenAI key an installation is served', () => {
  let probot: Probot;

  beforeEach(() => {
    nock.disableNetConnect();

    delete process.env.OPENAI_API_KEY;
    delete process.env.ALLOW_SHARED_KEY;
    delete process.env.MAX_PATCH_LENGTH;
    delete process.env.IGNORE;
    delete process.env.APP_BASE_URL;

    MockChat.mockClear();
    mockCodeReview.mockReset();
    mockCodeReview.mockResolvedValue('Looks good to me!');

    mockedStore.isConfigured.mockReset();
    mockedStore.getSettings.mockReset();
    mockedStore.forgetInstallation.mockReset();
    mockedStore.forgetInstallation.mockResolvedValue(undefined);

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
  });

  const receive = (action = 'opened') =>
    probot.receive({
      name: 'pull_request',
      payload: { ...payload, action },
    } as any);

  test("uses the installation's own stored key in preference to the shared one", async () => {
    // The shared key is set *and* a stored key exists: the stored one wins,
    // so an operator who forgets to unset the env var does not quietly pay.
    process.env.OPENAI_API_KEY = 'sk-operator-shared';
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockResolvedValue(
      settings({ openaiApiKey: 'sk-customer-own' }),
    );

    mockAccessToken();
    mockCompare();
    mockReviewComment();

    await receive();

    expect(mockedStore.getSettings).toHaveBeenCalledWith(INSTALLATION_ID);
    expect(MockChat).toHaveBeenCalledWith('sk-customer-own');
    expect(MockChat).not.toHaveBeenCalledWith('sk-operator-shared');
  });

  test('refuses the shared key when a settings store is configured', async () => {
    // Multi-tenant deployment, installation has set no key: it must not be
    // served by the operator's key.
    process.env.OPENAI_API_KEY = 'sk-operator-shared';
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockResolvedValue(null);

    mockAccessToken();
    const comments = captureIssueComment();

    await receive();

    expect(MockChat).not.toHaveBeenCalled();
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain('No OpenAI API key is set');
    // This comment is the whole migration path for anyone upgrading. Until
    // this version the key came from the repository's OPENAI_API_KEY Actions
    // variable, which is what the old README told them to set, so an
    // installation that did precisely that now reads "no API key is set" and
    // has nothing pointing at the reason. Pinned so the line cannot quietly
    // go missing while the breaking change it explains remains.
    expect(comments[0]).toContain('Actions variable');
  });

  test('allows the shared key when an operator opts in explicitly', async () => {
    process.env.OPENAI_API_KEY = 'sk-operator-shared';
    process.env.ALLOW_SHARED_KEY = 'true';
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockResolvedValue(null);

    mockAccessToken();
    mockCompare();
    mockReviewComment();

    await receive();

    expect(MockChat).toHaveBeenCalledWith('sk-operator-shared');
  });

  test('uses the environment key when there is no store at all', async () => {
    // The GitHub Action and single-tenant deployments.
    process.env.OPENAI_API_KEY = 'sk-single-tenant';
    mockedStore.isConfigured.mockReturnValue(false);

    mockAccessToken();
    mockCompare();
    mockReviewComment();

    await receive();

    expect(mockedStore.getSettings).not.toHaveBeenCalled();
    expect(MockChat).toHaveBeenCalledWith('sk-single-tenant');
  });

  test('links to the settings page when the deployment knows its URL', async () => {
    process.env.APP_BASE_URL = 'https://review.example.com/';
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockResolvedValue(null);

    mockAccessToken();
    const comments = captureIssueComment();

    await receive();

    expect(comments[0]).toContain('https://review.example.com/api/settings');
  });

  // The App installs on personal accounts as well as organizations, and
  // administrableInstallations supports both — it compares account ids for a
  // personal installation. The comment told every such customer that "an
  // organization owner" had to fix it, which for them names nobody. Raised on
  // PR #6.
  test('the missing-key comment does not assume an organization', async () => {
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockResolvedValue(null);

    mockAccessToken();
    const comments = captureIssueComment();

    await receive();

    expect(comments[0]).not.toContain('organization owner');
    expect(comments[0]).toContain('owner of this account');
  });

  test('does not repeat the missing-key comment on every pushed commit', async () => {
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockResolvedValue(null);

    const comments = captureIssueComment();

    await receive('synchronize');

    expect(comments).toHaveLength(0);
  });

  test('stays quiet when the store itself is unreachable', async () => {
    // An operator-side outage is not the customer's fault, so it must not
    // produce a comment telling them to set a key they may already have set.
    process.env.OPENAI_API_KEY = 'sk-operator-shared';
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockRejectedValue(new Error('connection refused'));

    const comments = captureIssueComment();

    await receive();

    expect(MockChat).not.toHaveBeenCalled();
    expect(comments).toHaveLength(0);
  });

  test('an unreadable stored key never falls back to the shared key', async () => {
    // The case above leaves ALLOW_SHARED_KEY unset, so the shared key is
    // refused regardless and the test cannot tell "returned early" apart from
    // "shared key refused". With it set to true the early return is the only
    // thing standing between an undecryptable row — a key stored under a
    // previous ENCRYPTION_KEY, say — and that customer's reviews being
    // quietly billed to the operator's account, which is the whole thing this
    // store exists to prevent.
    process.env.OPENAI_API_KEY = 'sk-operator-shared';
    process.env.ALLOW_SHARED_KEY = 'true';
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockRejectedValue(
      new Error('Unsupported state or unable to authenticate data'),
    );

    const comments = captureIssueComment();

    await receive();

    expect(MockChat).not.toHaveBeenCalled();
    expect(comments).toHaveLength(0);
  });

  /**
   * A stored key that decrypts to blank is unusable, not absent.
   *
   * ?? falls back only for null and undefined, so a blank key reached
   * new Chat('') and came back as an authentication error from OpenAI rather
   * than as the configuration problem it is. The review that raised it
   * suggested ||, which would instead have fallen through to the shared key,
   * billing the operator for an installation whose own key is unusable — the
   * outcome the row binding exists to prevent. It does neither: the
   * installation is told to set a key. Raised on PR #6.
   */
  test.each([
    ['empty', ''],
    ['whitespace', '   '],
  ])(
    'a %s stored key asks for one, and never bills the shared key',
    async (_name, value) => {
      process.env.OPENAI_API_KEY = 'sk-operator-shared';
      process.env.ALLOW_SHARED_KEY = 'true';
      mockedStore.isConfigured.mockReturnValue(true);
      mockedStore.getSettings.mockResolvedValue({
        openaiApiKey: value,
        maxPatchLength: null,
        ignore: null,
      });

      mockAccessToken();
      const comments = captureIssueComment();

      await receive();

      expect(MockChat).not.toHaveBeenCalled();
      expect(comments).toHaveLength(1);
      expect(comments[0]).toContain('settings page');
    },
  );
});

describe('per-installation review options', () => {
  let probot: Probot;

  beforeEach(() => {
    nock.disableNetConnect();
    delete process.env.OPENAI_API_KEY;
    delete process.env.MAX_PATCH_LENGTH;
    delete process.env.IGNORE;

    MockChat.mockClear();
    mockCodeReview.mockReset();
    mockCodeReview.mockResolvedValue('Looks good to me!');

    mockedStore.isConfigured.mockReset();
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.getSettings.mockReset();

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
  });

  test("honours the installation's own diff-size limit over the deployment default", async () => {
    process.env.MAX_PATCH_LENGTH = '100000';
    mockedStore.getSettings.mockResolvedValue(
      settings({ openaiApiKey: 'sk-customer', maxPatchLength: 5 }),
    );

    mockAccessToken();
    mockCompare();

    await probot.receive({
      name: 'pull_request',
      payload: { ...payload, action: 'opened' },
    } as any);

    // The patch is longer than 5 characters, so it is skipped entirely.
    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('ignores an unparseable diff-size limit instead of removing the limit', async () => {
    // +'banana' is NaN and every comparison with NaN is false, so a typo here
    // used to let patches of any size through rather than capping them.
    process.env.MAX_PATCH_LENGTH = 'banana';
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      mockedStore.getSettings.mockResolvedValue(
        settings({ openaiApiKey: 'sk-customer', maxPatchLength: 5 }),
      );

      mockAccessToken();
      mockCompare();

      await probot.receive({
        name: 'pull_request',
        payload: { ...payload, action: 'opened' },
      } as any);

      // The stored limit of 5 still applies: the bad env var is ignored, not
      // treated as "no limit".
      expect(mockCodeReview).not.toHaveBeenCalled();
      // The stored value short-circuits the env lookup entirely, so the bad
      // deployment value is never even parsed here.
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  /**
   * Unset and invalid both used to mean no limit at all, so the two worst
   * inputs — saying nothing, and saying something wrong — produced the most
   * expensive possible behaviour on the customer's own API key. A huge patch
   * is a lockfile or a minified bundle, where the review is worthless and the
   * bill is largest. Those two are now skipped earlier and more cheaply by
   * DEFAULT_IGNORE_LIST; this cap is what still catches generated files that
   * no list anticipated.
   */
  describe('the default cap is finite', () => {
    // Comfortably past DEFAULT_MAX_PATCH_LENGTH (100_000).
    const huge = {
      commits: [{ sha: 'head-sha' }],
      files: [
        {
          // A plainly ordinary source path, not the lockfile this used to
          // use. Lockfiles are now covered by DEFAULT_IGNORE_LIST, so one
          // never reaches the size check at all and these cases could not
          // distinguish a cap that was removed from a file that was skipped
          // earlier. Named so that no present or future entry in that list
          // could plausibly match it: the cap is what is under test here,
          // and nothing about the path should suggest otherwise.
          filename: 'src/large-file.ts',
          status: 'modified',
          patch: '+'.repeat(150_000),
        },
      ],
    };

    const review = async () => {
      mockedStore.getSettings.mockResolvedValue(
        settings({ openaiApiKey: 'sk-customer' }),
      );
      mockAccessToken();
      mockCompare(huge);

      await probot.receive({
        name: 'pull_request',
        payload: { ...payload, action: 'opened' },
      } as any);
    };

    test('skips an oversized patch when no limit is configured', async () => {
      delete process.env.MAX_PATCH_LENGTH;

      await review();

      expect(mockCodeReview).not.toHaveBeenCalled();
    });

    test('skips an oversized patch when the configured limit is unusable', async () => {
      process.env.MAX_PATCH_LENGTH = 'banana';
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        await review();

        expect(mockCodeReview).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });

    /**
     * Blank is blank however it is spelled.
     *
     * '' already meant "use the default", but '   ' fell through to
     * Number('   '), which is 0, so it was reported as an unusable limit and
     * logged a warning. The behaviour was safe — the default applied either
     * way — but it told the operator their configuration was broken when it
     * was merely empty. Raised on PR #6.
     */
    test('a whitespace-only limit is the default, and says nothing', async () => {
      process.env.MAX_PATCH_LENGTH = '   ';
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        await review();

        // Same outcome as no limit at all: the oversized patch is skipped.
        expect(mockCodeReview).not.toHaveBeenCalled();

        // And no complaint about it, which is the part that changed.
        const complained = warn.mock.calls.some((call) =>
          call.some(
            (arg) =>
              typeof arg === 'string' &&
              arg.includes('not a positive whole number'),
          ),
        );

        expect(complained).toBe(false);
      } finally {
        warn.mockRestore();
      }
    });

    // Removing the cap is still possible; it just has to be asked for.
    test.each(['unlimited', 'none', 'off', 'infinity', 'UNLIMITED', ' none '])(
      'reviews an oversized patch when the limit is explicitly %p',
      async (value) => {
        process.env.MAX_PATCH_LENGTH = value;

        await review();

        expect(mockCodeReview).toHaveBeenCalled();
      },
    );
  });

  test('a bad deployment limit does not let an oversized patch through', async () => {
    process.env.MAX_PATCH_LENGTH = 'banana';
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      // No stored limit, so the deployment value is the only one in play.
      mockedStore.getSettings.mockResolvedValue(
        settings({ openaiApiKey: 'sk-customer' }),
      );

      mockAccessToken();
      mockCompare();

      await probot.receive({
        name: 'pull_request',
        payload: { ...payload, action: 'opened' },
      } as any);

      // An unusable value behaves as if it were absent, which is still the
      // right call — but absent now means the default cap, not no cap. This
      // patch is small, so it is reviewed either way; the test below is the
      // one that shows the cap is finite.
      expect(mockCodeReview).toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'MAX_PATCH_LENGTH is not a positive whole number, falling back to 100000',
        ),
      );
    } finally {
      warn.mockRestore();
    }
  });

  test('a trailing slash ignores everything under that directory', async () => {
    // The reason this exists: exact matching cannot express "skip the
    // generated bundle", which is most of this repository's review traffic.
    process.env.IGNORE = 'src/';
    mockedStore.getSettings.mockResolvedValue(
      settings({ openaiApiKey: 'sk-customer' }),
    );

    mockAccessToken();
    mockCompare();

    await probot.receive({
      name: 'pull_request',
      payload: { ...payload, action: 'opened' },
    } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('a directory entry does not ignore a sibling with the same prefix', async () => {
    // 'src' without the slash is an exact entry, so it must not swallow
    // src/example.ts; and a directory entry must not match a path that merely
    // starts with the same characters, such as 'srcfoo/x.ts'.
    process.env.IGNORE = 'src\nsrcfoo/';
    mockedStore.getSettings.mockResolvedValue(
      settings({ openaiApiKey: 'sk-customer' }),
    );

    mockAccessToken();
    mockCompare();

    await probot.receive({
      name: 'pull_request',
      payload: { ...payload, action: 'opened' },
    } as any);

    expect(mockCodeReview).toHaveBeenCalled();
  });

  test('matches a deployment ignore list pasted with Windows line endings', async () => {
    // \r\n used to leave entries ending in \r, which match no repository path,
    // so the list silently did nothing while looking correctly configured.
    process.env.IGNORE = 'src/example.ts\r\nother.ts\r\n';
    mockedStore.getSettings.mockResolvedValue(
      settings({ openaiApiKey: 'sk-customer' }),
    );

    mockAccessToken();
    mockCompare();

    await probot.receive({
      name: 'pull_request',
      payload: { ...payload, action: 'opened' },
    } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('ignores a stored patch limit of zero instead of skipping everything', async () => {
    // The column is an INTEGER so it cannot hold NaN, but a zero or negative
    // reaching it out of band would compare as "every patch is too long".
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      mockedStore.getSettings.mockResolvedValue(
        settings({ openaiApiKey: 'sk-customer', maxPatchLength: 0 }),
      );

      mockAccessToken();
      mockCompare();

      await probot.receive({
        name: 'pull_request',
        payload: { ...payload, action: 'opened' },
      } as any);

      expect(mockCodeReview).toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('saved patch-size limit for installation'),
      );
    } finally {
      warn.mockRestore();
    }
  });

  test("honours the installation's own ignore list over the deployment default", async () => {
    process.env.IGNORE = 'something-else.ts';
    mockedStore.getSettings.mockResolvedValue(
      settings({ openaiApiKey: 'sk-customer', ignore: 'src/example.ts' }),
    );

    mockAccessToken();
    mockCompare();

    await probot.receive({
      name: 'pull_request',
      payload: { ...payload, action: 'opened' },
    } as any);

    expect(mockCodeReview).not.toHaveBeenCalled();
  });

  test('an emptied ignore list means nothing is ignored, not the default', async () => {
    // The customer cleared the list. Treating the empty string as "unset"
    // would quietly reinstate the deployment-wide IGNORE and skip the file.
    process.env.IGNORE = 'src/example.ts';
    mockedStore.getSettings.mockResolvedValue(
      settings({ openaiApiKey: 'sk-customer', ignore: '' }),
    );

    mockAccessToken();
    mockCompare();

    await probot.receive({
      name: 'pull_request',
      payload: { ...payload, action: 'opened' },
    } as any);

    expect(mockCodeReview).toHaveBeenCalled();
  });

  test('an emptied ignore list also beats the built-in default', async () => {
    // The case above proves an emptied list beats a deployment-wide IGNORE.
    // With no IGNORE set there is still the built-in default to beat, and
    // dist/ is in it - so without this, "skip nothing" would quietly stop
    // meaning nothing for exactly the files the default names.
    delete process.env.IGNORE;
    mockedStore.getSettings.mockResolvedValue(
      settings({ openaiApiKey: 'sk-customer', ignore: '' }),
    );

    mockAccessToken();
    mockCompare({
      commits: [{ sha: 'head-sha' }],
      files: [
        { filename: 'dist/index.js', status: 'modified', patch: PATCH },
      ],
    });

    await probot.receive({
      name: 'pull_request',
      payload: { ...payload, action: 'opened' },
    } as any);

    expect(mockCodeReview).toHaveBeenCalled();
  });
});

describe('uninstalling', () => {
  let probot: Probot;

  beforeEach(() => {
    nock.disableNetConnect();
    mockedStore.isConfigured.mockReset();
    mockedStore.forgetInstallation.mockReset();
    mockedStore.forgetInstallation.mockResolvedValue(undefined);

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
  });

  const uninstall = () =>
    probot.receive({
      name: 'installation',
      payload: {
        action: 'deleted',
        installation: { id: INSTALLATION_ID, account: { login: 'hiimbex' } },
      },
    } as any);

  test('forgets the stored key', async () => {
    mockedStore.isConfigured.mockReturnValue(true);

    await uninstall();

    expect(mockedStore.forgetInstallation).toHaveBeenCalledWith(
      INSTALLATION_ID,
    );
  });

  test('does nothing when there is no store', async () => {
    mockedStore.isConfigured.mockReturnValue(false);

    await uninstall();

    expect(mockedStore.forgetInstallation).not.toHaveBeenCalled();
  });

  /**
   * This used to assert the opposite — that a failed deletion was swallowed.
   * Swallowing answered 200, so GitHub recorded the delivery as succeeded and
   * the customer's key stayed in the database with nothing left to prompt
   * another attempt. Propagating makes Probot answer 500, which GitHub
   * records as a failed delivery: redeliverable for three days rather than
   * lost. GitHub does not redeliver it by itself.
   */
  test('propagates a failure to forget, so the delivery is not recorded as succeeded', async () => {
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.forgetInstallation.mockRejectedValue(new Error('db down'));

    await expect(uninstall()).rejects.toThrow(/db down/);
  });
});
