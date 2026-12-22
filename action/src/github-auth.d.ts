/** How long a signed-in session lasts, in seconds. */
export declare const SESSION_MAX_AGE: number;
export declare const SESSION_COOKIE = "cr_session";
export declare const STATE_COOKIE = "cr_oauth_state";
export type Session = {
    token: string;
    login: string;
    userId: number;
    expiresAt: number;
};
export type Installation = {
    id: number;
    account: string;
    targetType: 'User' | 'Organization';
};
export declare class OAuthNotConfiguredError extends Error {
}
export declare const isOAuthConfigured: () => boolean;
export declare const authorizeUrl: (state: string, redirectUri: string) => string;
/** A non-2xx answer from GitHub, carrying the status so callers can tell
 *  "you are not an admin" apart from "this App cannot read memberships". */
export declare class GitHubError extends Error {
    readonly status: number;
    constructor(message: string, status: number);
}
/** Trade an OAuth code for a user access token. */
export declare const exchangeCode: (code: string, redirectUri: string) => Promise<string>;
export declare const createSession: (token: string) => Promise<Session>;
export declare const sealSession: (session: Session) => string;
export declare const openSession: (sealed: string | undefined) => Session | null;
/**
 * The installations this user may configure.
 *
 * `GET /user/installations` lists installations of this App that the user can
 * see, which for an organization includes plain members. Setting the key that
 * pays for an organization's reviews is an admin decision, so organization
 * installations are additionally checked against the user's membership role.
 */
export declare const administrableInstallations: (session: Session) => Promise<Installation[]>;
/** Whether this session may configure this installation. */
export declare const mayConfigure: (session: Session, installationId: number) => Promise<boolean>;
export declare const stateMatches: (fromCookie: string | undefined, fromQuery: string | undefined) => boolean;
