import type { Installation } from './github-auth.js';
/**
 * The settings page. Plain server-rendered HTML with no external resources,
 * so it needs no build step and no script-src allowances.
 *
 * A stored key is never rendered back. The page only reports whether one is
 * set, which is all a customer needs to know to decide whether to replace it.
 */
export type InstallationView = Installation & {
    hasKey: boolean;
    maxPatchLength: number | null;
    ignore: string | null;
};
export declare const signInPage: (loginUrl: string, reason?: string) => string;
export declare const errorPage: (message: string) => string;
export declare const settingsPage: (login: string, installations: InstallationView[], notice?: {
    kind: 'ok' | 'bad';
    message: string;
}) => string;
