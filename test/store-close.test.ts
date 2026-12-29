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
let opened = 0;
let failEnd = false;

// Each client gets its own id, so a test can say which one was ended rather
// than only how many were.
jest.mock('postgres', () => ({
  __esModule: true,
  default: () => {
    const id = `client-${(opened += 1)}`;

    created.push(id);

    const client = (() => {
      throw new Error('no query was expected in this test');
    }) as unknown as {
      end: (options?: { timeout?: number }) => Promise<void>;
    };

    client.end = async () => {
      ended.push(id);

      if (failEnd) {
        throw new Error(`end failed for ${id}`);
      }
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
    // appeared: the promise assigned `client` after close() had returned, and
    // nothing ever closed it. It now ends itself and tells its caller, rather
    // than becoming a cached connection nobody owns.
    await expect(opening).rejects.toThrow(/closed while connecting/);

    // Every client that was created was also ended.
    expect(created).toEqual(['client-1']);
    expect(ended).toEqual(created);
  });

  /**
   * The first fix for the above was incomplete, which a second review pass
   * caught. close() took the in-flight promise but did not stop a concurrent
   * sql() from opening another client into the same slot: the connect in
   * flight at shutdown resolved and assigned `client`, the new request
   * assigned over it, and close() ended whichever was there — leaking the
   * first and closing the one the new request was about to use. Reproduced
   * before fixing: created client-1 and client-2, ended client-2, leaked
   * client-1.
   */
  test('a connect requested while closing neither leaks nor is closed out from under its caller', async () => {
    process.env.DATABASE_URL = URL;

    created.length = 0;
    ended.length = 0;

    const first = store.sql(); // in flight when shutdown starts
    const closing = store.close();
    const second = store.sql(); // arrives mid-shutdown

    const [firstResult, , secondResult] = await Promise.allSettled([
      first,
      closing,
      second,
    ]);

    // Two clients were opened in total: the one being shut down and the one
    // the late request asked for.
    expect(created).toHaveLength(2);

    // The late request gets a working connection rather than a closed one.
    expect(secondResult.status).toBe('fulfilled');

    // The connect caught by shutdown does not silently become a cached
    // connection; it is handed back and its caller is told.
    expect(firstResult.status).toBe('rejected');

    // Exactly one client is still open: the late request's. Nothing leaked.
    const open = created.filter((c) => !ended.includes(c));
    expect(open).toHaveLength(1);
    expect(await second).toBeDefined();

    // And closing again ends that one too, leaving nothing behind.
    await store.close();
    expect(created.filter((c) => !ended.includes(c))).toHaveLength(0);
  });

  /**
   * A client abandoned at shutdown is hung up before close() returns, and a
   * failure to hang it up does not escape.
   *
   * end() used to be called without await and without a catch. close()
   * therefore returned while the abandoned client was still shutting down,
   * contradicting its own doc comment, and a rejection from end() became an
   * unhandled rejection — which terminates the process on current Node.
   * Failing to hang up a connection during shutdown should not do that.
   * Raised on PR #6.
   */
  test('an abandoned client that fails to hang up does not escape', async () => {
    process.env.DATABASE_URL = URL;
    failEnd = true;

    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);

    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const opening = store.sql();

      await store.close();

      await expect(opening).rejects.toThrow(/closed while connecting/);

      // Let any detached rejection surface before asserting none did.
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(unhandled).toEqual([]);
      expect(warn).toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', onUnhandled);
      warn.mockRestore();
      failEnd = false;
    }
  });
});
