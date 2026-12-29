/**
 * Storing a customer's key — the one store operation that encrypts.
 *
 * Apart from store.ts so that src/bot.ts, and therefore the GitHub Action's
 * ncc bundle, has no import path to crypto-write.ts. See that file for the
 * bundler defect this avoids. The bot only reads settings; the settings
 * routes under api/ write them, so nothing legitimate is cut off by the
 * split.
 */
export declare const putApiKey: (installationId: number, apiKey: string) => Promise<void>;
