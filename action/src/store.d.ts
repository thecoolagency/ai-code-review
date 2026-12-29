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
export declare const isConfigured: () => boolean;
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
export declare const sql: () => Promise<Sql>;
/**
 * Close the pool. For tests and graceful shutdown.
 *
 * Shutdown is not terminal: a sql() after this opens a fresh connection, which
 * is what the tests rely on. What it guarantees is that every client opened
 * before this call is ended — including one still being opened — and that it
 * never ends a client belonging to a later call.
 */
export declare const close: () => Promise<void>;
/**
 * Settings for one installation, or null when the store is not configured or
 * holds no row. Decryption failures are not swallowed: a row that will not
 * decrypt means the master key changed, and silently reviewing nothing would
 * hide that.
 */
export declare const getSettings: (installationId: number) => Promise<InstallationSettings | null>;
/**
 * What the settings page needs: whether a key is set, and the options, with
 * no decryption. Rendering the page must not depend on the master key still
 * matching every stored row, or one bad row would take the page down.
 */
export declare const getView: (installationId: number) => Promise<InstallationOptions & {
    hasKey: boolean;
}>;
export declare const deleteApiKey: (installationId: number) => Promise<void>;
export declare const putOptions: (installationId: number, options: InstallationOptions) => Promise<void>;
/**
 * Forget an installation entirely. Called when the App is uninstalled, so a
 * customer who removes it stops having their key stored here.
 */
export declare const forgetInstallation: (installationId: number) => Promise<void>;
export {};
