import * as envelope from './crypto-write.js';
import { installationKey } from './crypto-core.js';
import { sql } from './store.js';

/**
 * Storing a customer's key — the one store operation that encrypts.
 *
 * Apart from store.ts so that src/bot.ts, and therefore the GitHub Action's
 * ncc bundle, has no import path to crypto-write.ts. See that file for the
 * bundler defect this avoids. The bot only reads settings; the settings
 * routes under api/ write them, so nothing legitimate is cut off by the
 * split.
 */

export const putApiKey = async (
  installationId: number,
  apiKey: string,
): Promise<void> => {
  const encrypted = envelope.encrypt(apiKey, installationKey(installationId));

  await (await sql())`
    INSERT INTO installation_settings (installation_id, openai_api_key)
         VALUES (${installationId}, ${encrypted})
    ON CONFLICT (installation_id)
      DO UPDATE SET openai_api_key = ${encrypted},
                    updated_at = now()
  `;
};
