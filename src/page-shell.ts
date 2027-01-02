import { escapeHtml } from './http.js';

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
export const PRODUCT_NAME = 'TCA Pathwatch';

const STYLES = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 2.5rem 1.25rem;
    font: 15px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    background: Canvas; color: CanvasText;
  }
  main { max-width: 42rem; margin: 0 auto; }
  h1 { font-size: 1.5rem; margin: 0 0 .25rem; letter-spacing: -0.01em; }
  h2 { font-size: 1.0625rem; margin: 0; letter-spacing: -0.01em; }
  .muted { opacity: .65; }
  .lede { margin: 0 0 2rem; }
  section {
    border: 1px solid color-mix(in srgb, CanvasText 15%, transparent);
    border-radius: 10px; padding: 1.25rem; margin-bottom: 1rem;
  }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-bottom: 1rem; }
  .pill {
    font-size: .75rem; padding: .2rem .55rem; border-radius: 999px; white-space: nowrap;
    border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
  }
  .pill.set { border-color: #1a7f37; color: #1a7f37; }
  label { display: block; font-size: .8125rem; font-weight: 600; margin: 0 0 .3rem; }
  .hint { font-weight: 400; opacity: .65; }
  input[type=password], input[type=number], textarea {
    width: 100%; padding: .5rem .65rem; font: inherit; font-size: .875rem;
    border-radius: 6px; background: Canvas; color: CanvasText;
    border: 1px solid color-mix(in srgb, CanvasText 25%, transparent);
  }
  textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; resize: vertical; }
  .field { margin-bottom: 1rem; }
  .row { display: flex; gap: 1rem; flex-wrap: wrap; }
  .row > .field { flex: 1 1 12rem; margin-bottom: 0; }
  .actions { display: flex; gap: .5rem; align-items: center; margin-top: 1.25rem; }
  button {
    font: inherit; font-size: .875rem; font-weight: 600; cursor: pointer;
    padding: .45rem .9rem; border-radius: 6px; border: 1px solid transparent;
    background: #1f6feb; color: #fff;
  }
  button.secondary {
    background: transparent; color: CanvasText;
    border-color: color-mix(in srgb, CanvasText 25%, transparent);
  }
  .notice { padding: .75rem 1rem; border-radius: 8px; margin-bottom: 1.5rem; font-size: .875rem; }
  .notice.ok { background: color-mix(in srgb, #1a7f37 12%, transparent); }
  .notice.bad { background: color-mix(in srgb, #cf222e 12%, transparent); }
  footer { margin-top: 2rem; font-size: .8125rem; }
  a { color: #1f6feb; }
`;

export const layout = (
  title: string,
  body: string,
  options: { indexable?: boolean } = {},
): string => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${options.indexable === true ? '' : '<meta name="robots" content="noindex">'}
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body><main>${body}</main></body>
</html>`;

