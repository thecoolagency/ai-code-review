import { escapeHtml } from './http.js';
import { inheritedIgnoreText } from './ignore-defaults.js';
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

const layout = (title: string, body: string): string => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body><main>${body}</main></body>
</html>`;

export const signInPage = (loginUrl: string, reason?: string): string =>
  layout(
    'Sign in — CodeReview AI',
    `
    <h1>CodeReview AI</h1>
    <p class="lede muted">Set the OpenAI key used to review your pull requests.</p>
    ${reason ? `<div class="notice bad">${escapeHtml(reason)}</div>` : ''}
    <section>
      <p>Sign in with GitHub to choose which installation to configure.</p>
      <form method="get" action="${escapeHtml(loginUrl)}">
        <button type="submit">Sign in with GitHub</button>
      </form>
    </section>`,
  );

export const errorPage = (message: string): string =>
  layout(
    'CodeReview AI',
    `<h1>Something went wrong</h1>
     <div class="notice bad">${escapeHtml(message)}</div>
     <footer><a href="/api/settings">Back to settings</a></footer>`,
  );

const installationSection = (view: InstallationView): string => {
  const id = String(view.id);

  return `
    <section>
      <div class="head">
        <h2>${escapeHtml(view.account)}</h2>
        <span class="pill ${view.hasKey ? 'set' : ''}">${
          view.hasKey ? 'Key set' : 'No key set'
        }</span>
      </div>
      <form method="post" action="/api/settings/key">
        <input type="hidden" name="installation_id" value="${escapeHtml(id)}">
        <div class="field">
          <label for="key-${escapeHtml(id)}">
            OpenAI API key
            <span class="hint">${
              view.hasKey
                ? '— leave blank to keep the current key'
                : '— starts with sk-'
            }</span>
          </label>
          <input type="password" id="key-${escapeHtml(id)}" name="api_key"
                 autocomplete="off" spellcheck="false"
                 placeholder="${view.hasKey ? '••••••••••••' : 'sk-…'}">
        </div>
        <div class="row">
          <div class="field">
            <label for="max-${escapeHtml(id)}">
              Max diff length <span class="hint">— characters</span>
            </label>
            <input type="number" id="max-${escapeHtml(id)}" name="max_patch_length"
                   min="0" step="1" placeholder="no limit"
                   value="${
                     view.maxPatchLength === null
                       ? ''
                       : escapeHtml(String(view.maxPatchLength))
                   }">
          </div>
          <div class="field">
            <label for="ignore-${escapeHtml(id)}">
              Ignored paths <span class="hint">— one per line, exact</span>
            </label>
            <textarea id="ignore-${escapeHtml(id)}" name="ignore" rows="3"
                      placeholder="package-lock.json">${escapeHtml(
                        // Pre-filled with the built-in default when this
                        // installation has stored nothing, so what will be
                        // skipped is visible here rather than only in the
                        // README. It also makes an empty box mean exactly
                        // one thing: before this, a first save of nothing
                        // but an API key submitted an empty ignore field,
                        // which stored an empty override and opted the
                        // installation out of the default without anyone
                        // choosing that. A stored empty string still renders
                        // empty, because that customer did choose it.
                        view.ignore ?? inheritedIgnoreText(),
                      )}</textarea>
          </div>
        </div>
        <div class="actions">
          <button type="submit" name="action" value="save">Save</button>
          ${
            view.hasKey
              ? '<button type="submit" name="action" value="remove" class="secondary">Remove key</button>'
              : ''
          }
        </div>
      </form>
    </section>`;
};

export const settingsPage = (
  login: string,
  installations: InstallationView[],
  notice?: { kind: 'ok' | 'bad'; message: string },
): string =>
  layout(
    'Settings — CodeReview AI',
    `
    <h1>CodeReview AI</h1>
    <p class="lede muted">Signed in as ${escapeHtml(login)}.</p>
    ${
      notice
        ? `<div class="notice ${notice.kind}">${escapeHtml(notice.message)}</div>`
        : ''
    }
    ${
      installations.length
        ? installations.map(installationSection).join('')
        : `<section>
             <p>No installations found that you administer.</p>
             <p class="muted">Install the App on your account or an organization
             you own, then reload this page. Organization installations are
             configurable by owners only.</p>
           </section>`
    }
    <footer class="muted">
      Your key is encrypted before it is stored and is never shown again.
      It is used only to review pull requests in this installation, and is
      deleted when the App is uninstalled.
    </footer>`,
  );
