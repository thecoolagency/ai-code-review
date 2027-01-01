import { escapeHtml } from './http.js';
import { layout, PRODUCT_NAME } from './page-shell.js';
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

export const signInPage = (loginUrl: string, reason?: string): string =>
  layout(
    `Sign in — ${PRODUCT_NAME}`,
    `
    <h1>${PRODUCT_NAME}</h1>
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
    PRODUCT_NAME,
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
    `Settings — ${PRODUCT_NAME}`,
    `
    <h1>${PRODUCT_NAME}</h1>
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
      <p>
        Your key is encrypted before it is stored and is never shown again.
        It is used only to review pull requests in this installation, and is
        deleted when the App is uninstalled.
      </p>
      <!--
        The same two links the Marketplace listing points at. A customer
        deciding whether to paste a credential should be able to read the
        policy from the page asking for it, not only from the listing they
        may never have seen.
      -->
      <p><a href="/api/privacy">Privacy</a> · <a href="/api/support">Support</a></p>
    </footer>`,
  );
