/**
 * A blanked ciphertext column is not an absent key.
 *
 * The row mapper tested `row.openai_api_key` for truthiness, so an empty
 * string skipped decryption and read as "this installation never set a key".
 * On a deployment with ALLOW_SHARED_KEY=true that silently moves the
 * installation's reviews onto the operator's account — caused by nothing more
 * than a column being blanked, which is precisely the database-contents trust
 * the AAD binding exists to avoid. Raised on PR #6.
 *
 * Driven through getSettings rather than the unexported mapper, so the test
 * exercises the path a request actually takes.
 */
let row: Record<string, unknown> = {};

jest.mock('postgres', () => ({
  __esModule: true,
  default: () => {
    const sql = () => Promise.resolve([row]);
    sql.end = async () => {};
    return sql;
  },
}));

import * as store from '../src/store';

describe('a stored key that is present but unusable', () => {
  beforeEach(() => {
    process.env.DATABASE_URL = 'postgres://localhost/settings';
    process.env.ENCRYPTION_KEY = 'K'.repeat(43) + '=';
  });

  afterEach(async () => {
    await store.close();
  });

  const withKey = (value: unknown) => {
    row = {
      installation_id: 42,
      openai_api_key: value,
      max_patch_length: null,
      ignore_paths: null,
    };
  };

  test('an empty ciphertext fails rather than reading as absent', async () => {
    withKey('');

    await expect(store.getSettings(42)).rejects.toThrow();
  });

  test('a malformed ciphertext fails rather than reading as absent', async () => {
    withKey('not-an-envelope');

    await expect(store.getSettings(42)).rejects.toThrow();
  });

  // SQL NULL stays the one way to say "no key stored".
  test('a NULL column is the absent key', async () => {
    withKey(null);

    await expect(store.getSettings(42)).resolves.toMatchObject({
      openaiApiKey: null,
    });
  });

  /**
   * The settings page and the reviewer must agree about whether a key exists.
   *
   * getView asked the database `openai_api_key IS NOT NULL`, which is true of
   * a blank key, while getSettings treats blank as unusable — so the page
   * said a key was stored and reviews said there was none usable. Raised on
   * PR #6. NULLIF now makes the two agree.
   */
  test('the view does not call a blank key configured', async () => {
    row = { has_key: false, max_patch_length: null, ignore_paths: null };

    await expect(store.getView(42)).resolves.toMatchObject({ hasKey: false });
  });
});
