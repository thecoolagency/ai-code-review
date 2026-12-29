/**
 * Shutdown must not leave a connection behind.
 *
 * close() used to clear the cached in-flight promise, find `client` still
 * null, and return reporting a shut pool. The connect it abandoned then
 * resolved and assigned `client`, leaving a live connection nothing would
 * ever close — a leaked handle that hangs tests and defeats graceful
 * shutdown. Reported by a reviewer on PR #6.
 *
 * The driver is mocked rather than reached, so this runs without a database
 * and can observe exactly which clients were created and which were ended.
 */

const created: string[] = [];
const ended: string[] = [];

jest.mock('postgres', () => ({
  __esModule: true,
  default: (url: string) => {
    created.push(url);

    const client = (() => {
      throw new Error('no query was expected in this test');
    }) as unknown as {
      end: (options?: { timeout?: number }) => Promise<void>;
    };

    client.end = async () => {
      ended.push(url);
    };

    return client;
  },
}));

import * as store from '../src/store';

const URL = 'postgres://localhost/close-race';

describe('closing the settings store', () => {
  const original = process.env.DATABASE_URL;

  afterAll(async () => {
    await store.close();

    if (original === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = original;
    }
  });

  test('closes a connection that was still being opened', async () => {
    process.env.DATABASE_URL = URL;

    // Start a connect and do not await it: the driver import has not resolved,
    // so the module's `client` is still null at the moment close() runs. This
    // is the window a serverless cold start closes in.
    const opening = store.sql();

    await store.close();

    // Let the abandoned connect land. Before the fix this is where the leak
    // appeared: the promise assigned `client` after close() had returned.
    await opening;

    // Every client that was created was also ended.
    expect(created).toEqual([URL]);
    expect(ended).toEqual(created);
  });
});
