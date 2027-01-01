import { readFileSync } from 'node:fs';

import { privacyPage, supportPage } from '../src/policy-pages';

/**
 * A privacy policy is only worth serving if it is true, and the thing most
 * likely to make it untrue is a later change to what the App stores. These
 * tests tie the page to the schema and to the pages' own promises, so that
 * change breaks a test rather than quietly turning the policy into a
 * misstatement.
 */
describe('the privacy policy', () => {
  const html = privacyPage();

  test('is indexable, unlike the settings pages', () => {
    // The Marketplace requires the URL to be publicly reachable; noindex here
    // would be the one thing that defeats the purpose of the page.
    expect(html).not.toContain('noindex');
  });

  test('loads no external resources, as it claims', () => {
    expect(html).toContain('no external resources');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/src="https?:/i);
    expect(html).not.toMatch(/<link[^>]+stylesheet/i);
  });

  /**
   * The claim "only these columns" is checked against the migration rather
   * than trusted. A column added later without a matching change here fails
   * this test.
   */
  test('accounts for every column the schema actually has', () => {
    const sql = readFileSync('db/migrations/001_installation_settings.sql', 'utf8');
    const columns = [
      ...sql.matchAll(/^\s{2}(\w+)\s+(BIGINT|TEXT|INTEGER|TIMESTAMPTZ)/gm),
    ].map((match) => match[1]);

    // Guard the guard: if the regex stops matching, the test must fail rather
    // than vacuously pass on an empty list.
    expect(columns).toEqual(
      expect.arrayContaining(['installation_id', 'openai_api_key']),
    );

    const described: Record<string, RegExp> = {
      installation_id: /numeric GitHub installation id/,
      openai_api_key: /OpenAI API key, encrypted/,
      max_patch_length: /maximum diff size/,
      ignore_paths: /paths to skip/,
      created_at: /created and last changed/,
      updated_at: /created and last changed/,
    };

    for (const column of columns) {
      expect(described[column]).toBeDefined();
      expect(html).toMatch(described[column]);
    }
  });

  test('does not claim OpenAI retention is opted out of', () => {
    // src/chat.ts sends no retention flag, so the honest statement is that
    // the customer's own OpenAI agreement governs it. If that ever changes,
    // this is the test that should be updated alongside it.
    expect(html).toMatch(/does not ask OpenAI to exclude/);
  });

  test('promises deletion on uninstall, which the bot implements', () => {
    expect(html).toMatch(/Uninstalling the App deletes the whole row/);
    expect(readFileSync('src/bot.ts', 'utf8')).toContain(
      "app.on('installation.deleted'",
    );
  });

  /**
   * The claim about logs was false when first written and is the reason
   * src/log.ts exists: an Octokit error printed whole includes its request
   * body, which for a review comment is the review. The page now also admits
   * what the logs *do* hold, including the repository and pull request that
   * a failed call named, since describeError keeps the request URL.
   */
  test('describes the logs accurately, in both directions', () => {
    expect(html).toMatch(/do not record file contents, diffs, review text or API keys/);
    expect(html).toMatch(/the repository and pull request a request\s+concerned/);
    expect(html).toMatch(/reduced to those fields before they are logged/);

    // And the code that makes it true is wired in, not merely present.
    expect(readFileSync('src/bot.ts', 'utf8')).toContain('describeError(e)');
  });

  /**
   * The page names OpenAI concretely, which is true of this deployment and is
   * what a privacy policy should do. It is not true of a self-hosted copy
   * that repoints the endpoint, so the page says that too - and this test
   * holds the claim to the code that makes it possible.
   */
  test('the Marketplace-logging claim matches what the handler logs', () => {
    expect(html).toMatch(/the account name and plan from each Marketplace/);
    expect(html).toMatch(/cancellation does not delete your stored key/);

    const bot = readFileSync('src/bot.ts', 'utf8');

    // The page says the account name and plan are recorded. If the handler
    // stops logging them, or starts logging more, the page is no longer true.
    expect(bot).toContain("account?.login ?? 'unknown'");
    expect(bot).toContain("purchase?.plan?.name ?? 'unknown'");

    // The page promises a cancellation leaves stored settings alone. Pin that
    // the handler reaches for neither deletion path.
    const handler = bot.slice(
      bot.indexOf("'marketplace_purchase.purchased'"),
      bot.indexOf("'pull_request.opened'"),
    );
    expect(handler).not.toContain('forgetInstallation');
    expect(handler).not.toContain('deleteApiKey');
  });

  test('the configurable-endpoint caveat matches what the code supports', () => {
    expect(html).toMatch(/point it at a different OpenAI-compatible provider/);

    // The caveat is only honest while the endpoint really is configurable.
    expect(readFileSync('src/chat.ts', 'utf8')).toContain(
      'process.env.OPENAI_API_ENDPOINT',
    );
  });

  test('links support, and support links back', () => {
    expect(html).toContain('/api/support');
    expect(supportPage()).toContain('/api/privacy');
  });
});

describe('the support page', () => {
  const html = supportPage();

  test('is indexable and script-free too', () => {
    expect(html).not.toContain('noindex');
    expect(html).not.toMatch(/<script/i);
  });

  test('tells people not to send keys, and what to do if one leaked', () => {
    expect(html).toMatch(/Never include an API key/);
    expect(html).toMatch(/revoke it/i);
  });

  test('names a private channel for security reports', () => {
    expect(html).toMatch(/report suspected vulnerabilities privately/i);
  });

  test('covers each reason a review can be absent', () => {
    for (const reason of [
      /No key is set/,
      /Every changed file was skipped/,
      /diffs were too large/,
      /rejected or out of quota/,
    ]) {
      expect(html).toMatch(reason);
    }
  });
});
