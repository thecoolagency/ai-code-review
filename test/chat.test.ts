const sendMessageMock = jest.fn();

jest.mock('chatgpt', () => ({
  ChatGPTAPI: jest.fn().mockImplementation(() => ({
    sendMessage: sendMessageMock,
  })),
}));

import { ChatGPTAPI } from 'chatgpt';
import { Chat } from '../src/chat';

const MockedChatGPTAPI = ChatGPTAPI as unknown as jest.Mock;

const ENV_KEYS = [
  'MODEL',
  'LANGUAGE',
  'PROMPT',
  'OPENAI_API_ENDPOINT',
  'temperature',
  'top_p',
  'max_tokens',
];

describe('Chat', () => {
  beforeEach(() => {
    MockedChatGPTAPI.mockClear();
    sendMessageMock.mockReset();
    sendMessageMock.mockResolvedValue({ text: 'a review' });
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
  });

  const constructorParams = () => MockedChatGPTAPI.mock.calls[0][0];

  test('uses sane defaults', () => {
    new Chat('key');

    const params = constructorParams();
    expect(params.apiKey).toBe('key');
    expect(params.apiBaseUrl).toBe('https://api.openai.com/v1');
    expect(params.completionParams).toEqual({
      model: 'gpt-4',
      temperature: 1,
      top_p: 1,
      max_tokens: undefined,
    });
  });

  test('honors temperature=0 and top_p=0', () => {
    process.env.temperature = '0';
    process.env.top_p = '0';

    new Chat('key');

    expect(constructorParams().completionParams.temperature).toBe(0);
    expect(constructorParams().completionParams.top_p).toBe(0);
  });

  test('parses numeric env overrides', () => {
    process.env.MODEL = 'gpt-4o-mini';
    process.env.temperature = '0.4';
    process.env.max_tokens = '500';
    process.env.OPENAI_API_ENDPOINT = 'https://example.com/v1';

    new Chat('key');

    const params = constructorParams();
    expect(params.apiBaseUrl).toBe('https://example.com/v1');
    expect(params.completionParams).toMatchObject({
      model: 'gpt-4o-mini',
      temperature: 0.4,
      max_tokens: 500,
    });
  });

  test('ignores non-numeric temperature values', () => {
    process.env.temperature = 'hot';

    new Chat('key');

    expect(constructorParams().completionParams.temperature).toBe(1);
  });

  test('codeReview sends the patch inside the prompt', async () => {
    const chat = new Chat('key');

    const result = await chat.codeReview('some-diff');

    expect(result).toBe('a review');
    const prompt = sendMessageMock.mock.calls[0][0];
    expect(prompt).toContain('some-diff');
    expect(prompt).toContain('code review');
  });

  test('codeReview respects LANGUAGE and PROMPT overrides', async () => {
    process.env.LANGUAGE = 'French';
    process.env.PROMPT = 'Custom review instructions:';

    const chat = new Chat('key');
    await chat.codeReview('some-diff');

    const prompt = sendMessageMock.mock.calls[0][0];
    expect(prompt).toContain('Custom review instructions:');
    expect(prompt).toContain('Answer me in French.');
  });

  test('codeReview returns empty string for an empty patch', async () => {
    const chat = new Chat('key');

    expect(await chat.codeReview('')).toBe('');
    expect(sendMessageMock).not.toHaveBeenCalled();
  });
});
