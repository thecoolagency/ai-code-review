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
/** Close the pool. For tests and graceful shutdown. */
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
export declare const putApiKey: (installationId: number, apiKey: string) => Promise<void>;
export declare const deleteApiKey: (installationId: number) => Promise<void>;
export declare const putOptions: (installationId: number, options: InstallationOptions) => Promise<void>;
/**
 * Forget an installation entirely. Called when the App is uninstalled, so a
 * customer who removes it stops having their key stored here.
 */
export declare const forgetInstallation: (installationId: number) => Promise<void>;
