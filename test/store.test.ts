import * as store from '../src/store';
import { putApiKey } from '../src/store-write';

/**
 * The store is optional. These cover the path the GitHub Action and
 * single-tenant deployments take, where no database is configured at all:
 * reads must answer "nothing stored" rather than throwing, and the driver
 * must never be loaded.
 *
 * The behaviour against a real database is covered by
 * test/integration/store.mjs, which needs a Postgres to run.
 */
describe('settings store without a database', () => {
  const original = process.env.DATABASE_URL;

  beforeEach(() => {
    delete process.env.DATABASE_URL;
    process.env.ENCRYPTION_KEY = 'K'.repeat(43) + '=';
  });

  afterAll(() => {
    if (original === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = original;
    }
  });

  test('reports itself unconfigured', () => {
    expect(store.isConfigured()).toBe(false);

    process.env.DATABASE_URL = 'postgres://localhost/x';
    expect(store.isConfigured()).toBe(true);
  });

  test('reads answer that nothing is stored', async () => {
    await expect(store.getSettings(1)).resolves.toBeNull();
    await expect(store.getView(1)).resolves.toEqual({
      hasKey: false,
      maxPatchLength: null,
      ignore: null,
    });
  });

  test('forgetting an installation is a no-op', async () => {
    await expect(store.forgetInstallation(1)).resolves.toBeUndefined();
  });

  test('writes fail loudly instead of silently dropping the key', async () => {
    // A write with nowhere to go must not look like it succeeded.
    await expect(putApiKey(1, 'sk-whatever')).rejects.toThrow(
      /DATABASE_URL is not set/,
    );
    await expect(
      store.putOptions(1, { maxPatchLength: 10, ignore: null }),
    ).rejects.toThrow(/DATABASE_URL is not set/);
  });

  test('closing without ever connecting is safe', async () => {
    await expect(store.close()).resolves.toBeUndefined();
  });
});
