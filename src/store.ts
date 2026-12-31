import { describeError } from './log.js';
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

/**
 * Bumped by every close(), so a connect can tell whether the store was shut
 * down while it was still opening.
 *
 * Without it, close() and a concurrent sql() fight over one `client` slot: the
 * connect in flight at shutdown resolves and assigns `client`, a request
 * arriving mid-shutdown assigns over it, and close() then ends whichever
 * happens to be there — leaking the first and closing the one that request is
 * about to use. Raised by a reviewer on PR #6; reproduced before fixing.
 */
let generation = 0;

// Trimmed, to agree with config-check's notion of "set". Without it
// DATABASE_URL=" " made the preflight report no database while this said
// there was one and handed postgres(" ") to the driver. Raised on PR #6.
export const isConfigured = (): boolean =>
  Boolean(process.env.DATABASE_URL?.trim());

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
  // Trimmed, like isConfigured(). The previous commit trimmed only that one,
  // which left a direct caller here handing postgres(" ") to the driver while
  // the rest of the app considered the database unconfigured.
  const url = process.env.DATABASE_URL?.trim();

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
    const startedIn = generation;

    const attempt: Promise<Sql> = import('postgres').then(
      async ({ default: postgres }) => {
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

        // close() ran while this connect was in flight. Caching it now would
        // either leak it, or have close() end a client a later request is
        // already waiting on. Hand it back to the driver and fail this call
        // instead: whoever asked can ask again, and will get a connection from
        // the current generation.
        if (startedIn !== generation) {
          // Awaited rather than detached. Two reasons, both measured:
          // close() documents that it waits for every client opened before
          // it, "including one still being opened", and a `void`ed end() let
          // close() return while this one was still shutting down — the doc
          // comment promised something the code did not do. And if end()
          // rejects, a detached promise is an unhandled rejection, which on
          // current Node terminates the process; failing to hang up a
          // connection during shutdown should not take the process with it.
          // Raised on PR #6.
          try {
            await created.end({ timeout: 5 });
          } catch (e) {
            console.warn(
              'failed to hang up a settings connection abandoned at shutdown',
              describeError(e),
            );
          }

          throw new Error('the settings store was closed while connecting');
        }

        client = created;

        return created;
      },
    );

    connecting = attempt;

    // A failed import or connect must not stay cached, or the process can
    // never connect again. Clear it only while it is still the current
    // attempt: close() may have cleared it already, and a later sql() may
    // have put its own attempt there, which this one has no business
    // discarding. Doing it unconditionally would strand a connect another
    // caller is awaiting — the next call would find both `client` and
    // `connecting` empty and open a second client, which is what max: 1
    // exists to prevent.
    //
    // The generation guard above makes a stale attempt always reject, so this
    // handler now runs after every close() that catches a connect in flight,
    // where before it ran only on a genuine failure. Raised on PR #6; the
    // interleaving needed to observe it could not be reproduced, because the
    // replacement attempt resolves from the module cache before this handler
    // runs. Guarded because it is correct, not because a test caught it.
    void attempt.catch(() => {
      if (connecting === attempt) {
        connecting = null;
      }
    });
  }

  return connecting;
};

/**
 * Close the pool. For tests and graceful shutdown.
 *
 * Shutdown is not terminal: a sql() after this opens a fresh connection, which
 * is what the tests rely on. What it guarantees is that every client opened
 * before this call is ended — including one still being opened — and that it
 * never ends a client belonging to a later call.
 */
export const close = async (): Promise<void> => {
  // Everything opened up to here belongs to the generation being shut down.
  generation += 1;

  // Take both the cached promise and the cached client now, before any
  // awaiting. Reading `client` after the await instead is what made the first
  // attempt at this wrong: a request arriving mid-shutdown fills the slot
  // while close() is waiting, and close() then ends that one — the connection
  // its caller is about to use — rather than the one it set out to close.
  const pending = connecting;
  const closing = client;

  connecting = null;

  if (closing) {
    client = null;
  }

  // Wait for a connect from the generation just closed. It ends itself on
  // finding that generation gone, so this waits for that to happen rather
  // than closing anything here. Without the wait, close() could return while
  // a connection it is responsible for is still being opened. A connect that
  // failed leaves nothing to close, so its rejection is not an error here.
  if (pending) {
    await pending.catch(() => {});
  }

  if (closing) {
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
  // Only SQL NULL means "no key stored". An empty string is not absent, it is
  // a malformed envelope, and testing truthiness here skipped decryption for
  // it — so a blanked row read as "this installation never set a key", which
  // on a deployment with ALLOW_SHARED_KEY=true quietly moves its reviews onto
  // the operator's account. That is the one outcome the AAD binding exists to
  // prevent, and it would have come from trusting a column's contents. Sent
  // through decrypt instead, where it fails loudly and the caller abandons
  // the review rather than falling back. Raised on PR #6.
  openaiApiKey:
    row.openai_api_key === null || row.openai_api_key === undefined
      ? null
      : envelope.decrypt(
          row.openai_api_key,
          envelope.installationKey(installationId),
        ),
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
    -- NULLIF so a blank key is not reported as configured. getSettings
    -- treats blank as unusable, so without this the settings page said a key
    -- was stored while reviews said there was none usable. Raised on PR #6.
    SELECT NULLIF(openai_api_key, '') IS NOT NULL AS has_key,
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
