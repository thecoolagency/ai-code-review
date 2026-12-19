const createMock = jest.fn();
const constructorMock = jest.fn();

jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation((opts: unknown) => {
    constructorMock(opts);
    return {
      chat: { completions: { create: createMock } },
    };
  }),
}));

import { Chat } from '../src/chat';

const ENV_KEYS = [
  'MODEL',
  'LANGUAGE',
  'PROMPT',
  'OPENAI_API_ENDPOINT',
  'OPENAI_TIMEOUT_MS',
  'OPENAI_MAX_RETRIES',
  'temperature',
  'top_p',
  'max_tokens',
];

describe('Chat', () => {
  beforeEach(() => {
    constructorMock.mockClear();
    createMock.mockReset();
    createMock.mockResolvedValue({
      choices: [{ message: { content: 'a review' } }],
    });
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
  });

  const clientOptions = () => constructorMock.mock.calls[0][0];
  const requestBody = () => createMock.mock.calls[0][0];

  test('configures the client with sane defaults', () => {
    new Chat('key');

    expect(clientOptions()).toMatchObject({
      apiKey: 'key',
      baseURL: 'https://api.openai.com/v1',
      timeout: 120_000,
      maxRetries: 2,
    });
  });

  test('honors a custom API endpoint, timeout and retry count', () => {
    process.env.OPENAI_API_ENDPOINT = 'https://example.com/v1';
    process.env.OPENAI_TIMEOUT_MS = '5000';
    process.env.OPENAI_MAX_RETRIES = '0';

    new Chat('key');

    expect(clientOptions()).toMatchObject({
      baseURL: 'https://example.com/v1',
      timeout: 5000,
      maxRetries: 0,
    });
  });

  test('sends sane default completion params', async () => {
    await new Chat('key').codeReview('some-diff');

    expect(requestBody()).toMatchObject({
      model: 'gpt-5.6-terra',
      temperature: 1,
      top_p: 1,
      max_tokens: undefined,
    });
  });

  test('honors temperature=0 and top_p=0', async () => {
    process.env.temperature = '0';
    process.env.top_p = '0';

    await new Chat('key').codeReview('some-diff');

    expect(requestBody().temperature).toBe(0);
    expect(requestBody().top_p).toBe(0);
  });

  test('parses numeric env overrides', async () => {
    process.env.MODEL = 'gpt-4o-mini';
    process.env.temperature = '0.4';
    process.env.max_tokens = '500';

    await new Chat('key').codeReview('some-diff');

    expect(requestBody()).toMatchObject({
      model: 'gpt-4o-mini',
      temperature: 0.4,
      max_tokens: 500,
    });
  });

  test('ignores non-numeric temperature values', async () => {
    process.env.temperature = 'hot';

    await new Chat('key').codeReview('some-diff');

    expect(requestBody().temperature).toBe(1);
  });

  test('sends the patch inside the prompt', async () => {
    const result = await new Chat('key').codeReview('some-diff');

    expect(result).toBe('a review');
    const content = requestBody().messages[0].content;
    expect(content).toContain('some-diff');
    expect(content).toContain('code review');
  });

  test('respects LANGUAGE and PROMPT overrides', async () => {
    process.env.LANGUAGE = 'French';
    process.env.PROMPT = 'Custom review instructions:';

    await new Chat('key').codeReview('some-diff');

    const content = requestBody().messages[0].content;
    expect(content).toContain('Custom review instructions:');
    expect(content).toContain('Answer me in French.');
  });

  test('returns an empty string for an empty patch without calling the API', async () => {
    expect(await new Chat('key').codeReview('')).toBe('');
    expect(createMock).not.toHaveBeenCalled();
  });

  test('returns an empty string when the model returns no content', async () => {
    createMock.mockResolvedValue({ choices: [{ message: { content: null } }] });

    expect(await new Chat('key').codeReview('some-diff')).toBe('');
  });

  test('propagates API errors to the caller', async () => {
    createMock.mockRejectedValue(new Error('rate limited'));

    await expect(new Chat('key').codeReview('some-diff')).rejects.toThrow(
      'rate limited'
    );
  });
});
