import { createHmac } from 'node:crypto';
import { createServer, Server } from 'node:http';

import { createNodeMiddleware, createProbot } from 'probot';

import { robot } from '../src/bot';
import * as store from '../src/store';

jest.mock('../src/store');

const mockedStore = store as jest.Mocked<typeof store>;

/**
 * The uninstall handler rethrows so that GitHub records a failed delivery
 * rather than a successful one. That only holds if the throw actually reaches
 * GitHub as a non-2xx, which is a property of the middleware, not of the
 * handler — so check it over real HTTP rather than trusting the unit test's
 * rejected promise.
 *
 * What this buys is a recorded, redeliverable failure. GitHub does not
 * redeliver it automatically.
 */
describe('what GitHub sees when forgetting an installation fails', () => {
  const SECRET = 'test-secret';
  let server: Server;
  let port: number;

  beforeEach(async () => {
    jest.clearAllMocks();

    const probot = createProbot({
      overrides: { appId: 1, privateKey: 'x', secret: SECRET },
      env: { LOG_LEVEL: 'fatal' },
    });

    server = createServer(
      createNodeMiddleware(robot, { probot, webhooksPath: '/w' }),
    );

    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    port = (server.address() as { port: number }).port;
  });

  afterEach(() => {
    server.close();
  });

  const deliver = async (): Promise<number> => {
    const body = JSON.stringify({
      action: 'deleted',
      installation: { id: 42, account: { login: 'acme' } },
    });

    const res = await fetch(`http://127.0.0.1:${port}/w`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'installation',
        'x-github-delivery': 'delivery-1',
        'x-hub-signature-256':
          'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex'),
      },
      body,
    });

    return res.status;
  };

  test('a deletion that fails is reported as a failed delivery', async () => {
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.forgetInstallation.mockRejectedValue(new Error('db down'));

    // Not 2xx: swallowing the error answered 200, and GitHub then recorded
    // the delivery as succeeded while the key was still in the database.
    expect(await deliver()).toBeGreaterThanOrEqual(500);
  });

  test('a deletion that succeeds is reported as delivered', async () => {
    mockedStore.isConfigured.mockReturnValue(true);
    mockedStore.forgetInstallation.mockResolvedValue(undefined);

    expect(await deliver()).toBeLessThan(300);
    expect(mockedStore.forgetInstallation).toHaveBeenCalledWith(42);
  });
});
