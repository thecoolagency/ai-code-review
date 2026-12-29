import * as envelope from './crypto.js';

type Sql = import('postgres').Sql;

/**
 * Per-installation settings, so each customer of the App brings their own
 * OpenAI key rather than spending the operator's.
 *
 * The store is optional on purpose. The GitHub Action build and self-hosted
 * single-tenant deployments have no database; every read here answers "not
 * configured" for them and the caller falls back to the environment.
 */

export type InstallationOptions = {
  maxPatchLength: number | null;
  ignore: string | null;
};

export type InstallationSettings = InstallationOptions & {
  openaiApiKey: string | null;
};

type Row = {
  openai_api_key: string | null;
  max_patch_length: number | null;
  ignore_paths: string | null;
};

let client: Sql | null = null;
let connecting: Promise<Sql> | null = null;

export const isConfigured = (): boolean => Boolean(process.env.DATABASE_URL);

/**
 * The driver is imported on first use, not at module load.
 *
 * src/bot.ts is also bundled into the GitHub Action, which has no database
 * and must not pay to initialise one. Loading lazily also keeps the driver
 * (ESM-only) out of the way of the CommonJS test transform.
 *
 * Exported for store-write.ts, which shares this connection rather than
 * opening a second one. Not part of the store's public API: callers outside
 * these two modules should use the functions below, not raw SQL.
 */
export const sql = async (): Promise<Sql> => {
  const url = process.env.DATABASE_URL;

  if (!url) {
    throw new Error('DATABASE_URL is not set');
  }

  if (client) {
    return client;
  }

  // Cache the in-flight import, not just its result. Two requests arriving
  // together would both see a null client, both await the import, and both
  // construct a client; one would then be overwritten and leak its
  // connection, which is exactly what max: 1 is meant to prevent.
  if (!connecting) {
    connecting = import('postgres').then(({ default: postgres }) => {
      const created = postgres(url, {
        // One connection per function instance. Point DATABASE_URL at the
        // provider's pooled endpoint (pgbouncer) rather than raising this:
        // serverless scales by instance count, so a per-instance pool just
        // multiplies the connections the database has to hold open.
        max: 1,
        idle_timeout: 20,
        connect_timeout: 10,
        // Prepared statements are not supported through most poolers in
        // transaction mode.
        prepare: false,
        onnotice: () => {},
      });

      client = created;

      return created;
    });

    // A failed import must not be cached, or the process can never connect.
    connecting.catch(() => {
      connecting = null;
    });
  }

  return connecting;
};

/** Close the pool. For tests and graceful shutdown. */
export const close = async (): Promise<void> => {
  // Clear the cached promise as well, or the next call would hand back the
  // client this one just closed.
  const pending = connecting;
  connecting = null;

  // Wait for a connect that has started but not yet assigned `client`. Without
  // this, close() finds `client` null, returns reporting a shut pool, and the
  // abandoned promise then resolves and caches a live connection that nothing
  // will ever close. A cold start that is torn down while still connecting
  // lands in exactly that window. A connect that failed leaves nothing to
  // close, so its rejection is not an error here.
  if (pending) {
    await pending.catch(() => {});
  }

  if (client) {
    const closing = client;
    client = null;
    await closing.end({ timeout: 5 });
  }
};

// The installation id is passed in, not read from the row, so that the key is
// decrypted under the id it was looked up by. Taking it from the row would
// authenticate the envelope against whatever id the row itself carries, which
// is the value an attacker who could move rows about would control.
const toSettings = (
  installationId: number,
  row: Row,
): InstallationSettings => ({
  openaiApiKey: row.openai_api_key
    ? envelope.decrypt(
        row.openai_api_key,
        envelope.installationKey(installationId),
      )
    : null,
  maxPatchLength: row.max_patch_length,
  ignore: row.ignore_paths,
});

/**
 * Settings for one installation, or null when the store is not configured or
 * holds no row. Decryption failures are not swallowed: a row that will not
 * decrypt means the master key changed, and silently reviewing nothing would
 * hide that.
 */
export const getSettings = async (
  installationId: number,
): Promise<InstallationSettings | null> => {
  if (!isConfigured()) {
    return null;
  }

  const rows = await (await sql())<Row[]>`
    SELECT openai_api_key, max_patch_length, ignore_paths
      FROM installation_settings
     WHERE installation_id = ${installationId}
  `;

  return rows.length ? toSettings(installationId, rows[0]) : null;
};

/**
 * What the settings page needs: whether a key is set, and the options, with
 * no decryption. Rendering the page must not depend on the master key still
 * matching every stored row, or one bad row would take the page down.
 */
export const getView = async (
  installationId: number,
): Promise<InstallationOptions & { hasKey: boolean }> => {
  const absent = { hasKey: false, maxPatchLength: null, ignore: null };

  if (!isConfigured()) {
    return absent;
  }

  const rows = await (await sql())<
    {
      has_key: boolean;
      max_patch_length: number | null;
      ignore_paths: string | null;
    }[]
  >`
    SELECT openai_api_key IS NOT NULL AS has_key,
           max_patch_length,
           ignore_paths
      FROM installation_settings
     WHERE installation_id = ${installationId}
  `;

  if (!rows.length) {
    return absent;
  }

  return {
    hasKey: rows[0].has_key,
    maxPatchLength: rows[0].max_patch_length,
    ignore: rows[0].ignore_paths,
  };
};

export const deleteApiKey = async (installationId: number): Promise<void> => {
  await (await sql())`
    UPDATE installation_settings
       SET openai_api_key = NULL,
           updated_at = now()
     WHERE installation_id = ${installationId}
  `;
};

export const putOptions = async (
  installationId: number,
  options: InstallationOptions,
): Promise<void> => {
  await (await sql())`
    INSERT INTO installation_settings
                (installation_id, max_patch_length, ignore_paths)
         VALUES (${installationId}, ${options.maxPatchLength}, ${options.ignore})
    ON CONFLICT (installation_id)
      DO UPDATE SET max_patch_length = ${options.maxPatchLength},
                    ignore_paths = ${options.ignore},
                    updated_at = now()
  `;
};

/**
 * Forget an installation entirely. Called when the App is uninstalled, so a
 * customer who removes it stops having their key stored here.
 */
export const forgetInstallation = async (
  installationId: number,
): Promise<void> => {
  if (!isConfigured()) {
    return;
  }

  await (await sql())`
    DELETE FROM installation_settings WHERE installation_id = ${installationId}
  `;
};
