import http from 'http';
import type { AddressInfo } from 'net';

import { Chat } from '../src/chat';

/**
 * Exercises Chat against a real OpenAI-compatible HTTP server rather than a
 * mocked SDK, so the request shape, auth header, base URL routing and response
 * parsing are all verified end to end.
 */
describe('Chat (integration)', () => {
  let server: http.Server;
  let baseURL: string;
  let lastRequest: { headers: http.IncomingHttpHeaders; body: any; url: string };
  let respond: (res: http.ServerResponse) => void;

  beforeAll((done) => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        lastRequest = {
          headers: req.headers,
          url: req.url || '',
          body: JSON.parse(Buffer.concat(chunks).toString() || '{}'),
        };
        respond(res);
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      baseURL = `http://127.0.0.1:${port}/v1`;
      done();
    });
  });

  afterAll((done) => {
    server.close(() => done());
  });

  beforeEach(() => {
    process.env.OPENAI_API_ENDPOINT = baseURL;
    delete process.env.MODEL;
    delete process.env.max_tokens;
    respond = (res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-1',
          object: 'chat.completion',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: '  Looks fine.  ' },
              finish_reason: 'stop',
            },
          ],
        })
      );
    };
  });

  afterEach(() => {
    delete process.env.OPENAI_API_ENDPOINT;
    delete process.env.MODEL;
    delete process.env.max_tokens;
    delete process.env.OPENAI_MAX_RETRIES;
  });

  test('sends a well-formed chat completion request and parses the reply', async () => {
    process.env.MODEL = 'gpt-4o-mini';

    const result = await new Chat('secret-key').codeReview('@@ -1 +1 @@\n+x');

    expect(result).toBe('Looks fine.');
    expect(lastRequest.url).toBe('/v1/chat/completions');
    expect(lastRequest.headers.authorization).toBe('Bearer secret-key');
    expect(lastRequest.body).toMatchObject({
      model: 'gpt-4o-mini',
      temperature: 1,
      top_p: 1,
      messages: [{ role: 'user' }],
    });
    expect(lastRequest.body.messages[0].content).toContain('+x');
    // max_tokens is unset, so it must not be sent as an explicit null.
    expect(lastRequest.body.max_tokens ?? null).toBeNull();
  });

  test('surfaces API errors instead of returning a partial review', async () => {
    process.env.OPENAI_MAX_RETRIES = '0';
    respond = (res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
    };

    await expect(
      new Chat('bad-key').codeReview('@@ -1 +1 @@\n+x')
    ).rejects.toThrow(/invalid api key/i);
  });
});
