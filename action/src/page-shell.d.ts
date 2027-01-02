/**
 * The shell every server-rendered page shares: one stylesheet, no external
 * resources, so there is no build step and no script-src to allow.
 *
 * Lifted out of src/settings-page.ts when the policy pages needed it. They
 * cannot simply import it from there: the settings pages are noindex, and a
 * Marketplace listing requires its privacy and support URLs to be publicly
 * reachable, so whether a page may be indexed has to be the caller's choice
 * rather than a constant baked into the shell.
 */
/**
 * The product name, in one place.
 *
 * It was in seven: two policy page titles, four settings page titles and two
 * headings. A rename touched action.yml and left the rest behind, so a
 * customer arriving from the Marketplace met one name on the entry and
 * another on the page they landed on. action.yml's own comment asked for the
 * name to stay aligned with the settings pages, the README and the listing;
 * a comment could not enforce it, and a constant can.
 *
 * It has now been renamed twice, which is the argument for keeping it here
 * rather than recording each spelling in prose: the next change is this line
 * and nothing else.
 *
 * action.yml, the README and the listing are not TypeScript and cannot import
 * this, so a test asserts they agree with it rather than trusting anyone to
 * remember.
 */
export declare const PRODUCT_NAME = "TCA Pathwatch";
export declare const layout: (title: string, body: string, options?: {
    indexable?: boolean;
}) => string;
