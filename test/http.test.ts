import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';

import { readForm } from '../src/http';

/** A request whose body is still in the stream, as on a plain Node server. */
const streamed = (body: string): IncomingMessage =>
  Readable.from([Buffer.from(body, 'utf8')]) as unknown as IncomingMessage;

/**
 * A request a host already parsed: the stream is exhausted and the fields are
 * on `req.body`. This is what Vercel's Node.js runtime hands a function for
 * `application/x-www-form-urlencoded`.
 */
const preparsed = (body: unknown): IncomingMessage => {
  const req = Readable.from([]) as unknown as IncomingMessage;
  (req as IncomingMessage & { body?: unknown }).body = body;

  return req;
};

describe('readForm', () => {
  test('reads a body that is still in the stream', async () => {
    await expect(
      readForm(streamed('installation_id=42&api_key=sk-secret')),
    ).resolves.toEqual({ installation_id: '42', api_key: 'sk-secret' });
  });

  test('uses a body the host already parsed into fields', async () => {
    // Without this, the exhausted stream yields nothing and every submission
    // on Vercel looks empty — the request is rejected as "Missing
    // installation" however well-formed it was.
    await expect(
      readForm(preparsed({ installation_id: '42', api_key: 'sk-secret' })),
    ).resolves.toEqual({ installation_id: '42', api_key: 'sk-secret' });
  });

  test('decodes a body handed over as raw text', async () => {
    await expect(
      readForm(preparsed('installation_id=42&action=remove')),
    ).resolves.toEqual({ installation_id: '42', action: 'remove' });
  });

  test('decodes a body handed over as bytes', async () => {
    await expect(
      readForm(preparsed(Buffer.from('installation_id=42', 'utf8'))),
    ).resolves.toEqual({ installation_id: '42' });
  });

  test('coerces numeric fields a JSON parser produced', async () => {
    await expect(readForm(preparsed({ installation_id: 42 }))).resolves.toEqual(
      { installation_id: '42' },
    );
  });

  test('drops fields that are not single values', async () => {
    // An array would otherwise stringify into something that looks like an id.
    await expect(
      readForm(preparsed({ installation_id: ['42', '43'] })),
    ).resolves.toEqual({});
  });

  test('drops a repeated field on the streamed path too', async () => {
    // The same body expressed the way a raw form carries it. Taking the last
    // value here while dropping the array above would make one body mean two
    // different things depending on whether the host pre-parsed it.
    await expect(
      readForm(streamed('installation_id=42&installation_id=43&api_key=sk-x')),
    ).resolves.toEqual({ api_key: 'sk-x' });
  });

  test('drops a repeated field handed over as raw text', async () => {
    await expect(
      readForm(preparsed('installation_id=42&installation_id=43')),
    ).resolves.toEqual({});
  });

  test('refuses a body that is itself an array', async () => {
    // Object.entries(['42']) is [['0', '42']], so walking an array body would
    // build a form of numeric keys rather than refusing it.
    await expect(readForm(preparsed(['42', '43']))).resolves.toEqual({});
  });

  test('treats a body getter that throws as an empty form', async () => {
    // Vercel's req.body throws on a malformed payload. That is a bad request,
    // not a server fault, so it must not escape readForm.
    const req = Readable.from([]) as unknown as IncomingMessage;
    Object.defineProperty(req, 'body', {
      get() {
        throw new SyntaxError('Unexpected token in JSON');
      },
    });

    await expect(readForm(req)).resolves.toEqual({});
  });

  test('refuses a body past the size cap', async () => {
    const huge = 'x'.repeat(64 * 1024 + 1);

    await expect(readForm(streamed(`api_key=${huge}`))).rejects.toThrow(
      /too large/,
    );
  });
});
