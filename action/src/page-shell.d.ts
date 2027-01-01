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
 * headings. Renaming the Action to "TCA Patchwatch" in action.yml changed one
 * of those and left the rest saying "Patchwatch", so a customer arriving from
 * the Marketplace met one name on the listing and another on the page they
 * landed on. action.yml's own comment asks for the name to stay aligned with
 * the settings pages, the README and the listing; a comment could not enforce
 * it, and a constant can.
 *
 * action.yml cannot import this, being YAML GitHub reads directly, so a test
 * asserts the two agree rather than trusting anyone to remember.
 */
export declare const PRODUCT_NAME = "TCA Patchwatch";
export declare const layout: (title: string, body: string, options?: {
    indexable?: boolean;
}) => string;
