import OpenAI from 'openai';

const DEFAULT_PROMPT =
  'Below is a code patch, please help me do a brief code review on it. Any bug risks and/or improvement suggestions are welcome:';

const parseNumberEnv = (value: string | undefined): number | undefined => {
  if (value === undefined || value === '') {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isNaN(parsed) ? undefined : parsed;
};

export class Chat {
  private client: OpenAI;

  constructor(apikey: string) {
    this.client = new OpenAI({
      apiKey: apikey,
      baseURL: process.env.OPENAI_API_ENDPOINT || 'https://api.openai.com/v1',
      // A hung request would otherwise stall the whole review loop, since
      // files are reviewed sequentially.
      timeout: parseNumberEnv(process.env.OPENAI_TIMEOUT_MS) ?? 120_000,
      maxRetries: parseNumberEnv(process.env.OPENAI_MAX_RETRIES) ?? 2,
    });
  }

  private generatePrompt = (patch: string) => {
    const answerLanguage = process.env.LANGUAGE
      ? ` Answer me in ${process.env.LANGUAGE}.`
      : '';

    const prompt = process.env.PROMPT || DEFAULT_PROMPT;

    return `${prompt}${answerLanguage}
${patch}
`;
  };

  public codeReview = async (patch: string): Promise<string> => {
    if (!patch) {
      return '';
    }

    console.time('code-review cost');

    try {
      const res = await this.client.chat.completions.create({
        model: process.env.MODEL || 'gpt-5.6-terra',
        temperature: parseNumberEnv(process.env.temperature) ?? 1,
        top_p: parseNumberEnv(process.env.top_p) ?? 1,
        max_tokens: parseNumberEnv(process.env.max_tokens),
        messages: [
          {
            role: 'user',
            content: this.generatePrompt(patch),
          },
        ],
      });

      return res.choices[0]?.message?.content?.trim() || '';
    } finally {
      console.timeEnd('code-review cost');
    }
  };
}
