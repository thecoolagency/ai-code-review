import { layout, PRODUCT_NAME } from './page-shell.js';

/**
 * The privacy and support pages.
 *
 * A GitHub Marketplace listing requires a privacy policy URL and a support
 * URL, both publicly reachable. Serving them from the App itself rather than
 * a separate site keeps them deployed with the code they describe, so a
 * change to what the App stores and a change to the page that documents it
 * are the same commit and the same review.
 *
 * Every factual claim below is one that can be checked against the code:
 * db/migrations/001_installation_settings.sql for what is stored, src/chat.ts
 * for what leaves the deployment, src/crypto.ts for how the key is protected,
 * and the installation.deleted handler in src/bot.ts for deletion. Keep them
 * in step — a privacy policy that overstates is worse than none.
 */

/**
 * Who operates this deployment. Anyone self-hosting has to answer for their
 * own instance, so the text says "the operator of this deployment" rather
 * than naming one, except where a contact is unavoidable.
 */
const SUPPORT_EMAIL = 'support@ai-code-review.dev';
const REPOSITORY = 'https://github.com/thecoolagency/ai-code-review';

export const privacyPage = (): string =>
  layout(
    `Privacy — ${PRODUCT_NAME}`,
    `
    <h1>Privacy</h1>
    <p class="lede muted">What this App stores, what it sends elsewhere, and
    what it deletes.</p>

    <section>
      <h2>What is stored</h2>
      <p>One database row per installation, holding only:</p>
      <ul>
        <li>the numeric GitHub installation id;</li>
        <li>your OpenAI API key, encrypted;</li>
        <li>your per-installation settings — the maximum diff size to review
        and the list of paths to skip;</li>
        <li>when the row was created and last changed.</li>
      </ul>
      <p>No repository contents, no pull request diffs, no review output and
      no account names are stored. Your GitHub login is read while you are
      signed in, to decide which installations you may configure, and is not
      written to the database.</p>

      <h2>How the key is protected</h2>
      <p>The API key is encrypted with AES-256-GCM before it is written, and
      the master key is held in the deployment's environment rather than in
      the database, so a copy of the database alone does not reveal it. Each
      stored value is cryptographically bound to the installation it belongs
      to, so a row moved to another installation fails to decrypt rather than
      being used. The key is never shown again after you save it — the
      settings page reports only whether one is set.</p>

      <h2>What is sent to OpenAI</h2>
      <p>To review a pull request, the App sends the diff of each changed file
      it does not skip, together with its review prompt, to the OpenAI API,
      authenticated with <strong>your</strong> key. That request is made under
      your own OpenAI account and is governed by your agreement with OpenAI,
      including their data retention. This App does not ask OpenAI to exclude
      the request from retention, so if that matters to you, configure it on
      your OpenAI account.</p>
      <p>Files you exclude are never sent. Diffs above the configured size
      limit are skipped rather than truncated. Both are configurable on the
      settings page.</p>
      <p>This describes the deployment you are reading this page on, which
      sends to OpenAI. The App speaks the OpenAI API, so an operator running
      their own copy can point it at a different OpenAI-compatible provider,
      and on such a deployment the diff goes there instead. If you are using
      someone else's deployment and that distinction matters to you, ask the
      operator which endpoint theirs is configured with.</p>

      <h2>What is sent anywhere else</h2>
      <p>Nothing. There is no analytics, no telemetry and no third-party
      script: the pages this App serves load no external resources at all.</p>
      <p>The deployment's own server logs record what is needed to diagnose a
      failure: installation ids, the repository and pull request a request
      concerned, file paths, and the status and message of a failed API call.
      They do not record file contents, diffs, review text or API keys. Error
      objects are reduced to those fields before they are logged, rather than
      printed whole, because printing a failed request whole would include
      its payload.</p>

      <p>If you install through the GitHub Marketplace, the logs also record
      the account name and plan from each Marketplace purchase, change or
      cancellation event. GitHub requires a listing to subscribe to those
      events, and the account name is what makes the notification mean
      anything to the operator. Nothing else from those events is kept, and a
      Marketplace cancellation does not delete your stored key, because it
      does not uninstall the App; uninstalling does.</p>

      <h2>GitHub permissions</h2>
      <p>The App reads pull requests and repository contents in order to fetch
      the diff, and writes pull request comments in order to post a review. It
      does not write to your code.</p>

      <h2>Deletion</h2>
      <p>Removing your key on the settings page deletes it immediately.
      Uninstalling the App deletes the whole row, key included — keeping
      credentials for an installation that no longer exists would be
      indefensible. To have data removed at any other time, write to
      <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>

      <h2>Self-hosted deployments</h2>
      <p>This App is open source and can be run by anyone. If you installed it
      from someone else's deployment, the operator of that deployment holds
      the data described here, and this page describes the behaviour of the
      code rather than any promise they have made to you.</p>
    </section>

    <footer>
      <p><a href="/api/support">Support</a> · <a href="${REPOSITORY}">Source
      code</a></p>
    </footer>`,
    { indexable: true },
  );

export const supportPage = (): string =>
  layout(
    `Support — ${PRODUCT_NAME}`,
    `
    <h1>Support</h1>
    <p class="lede muted">How to get help, and what to try first.</p>

    <section>
      <h2>Get in touch</h2>
      <p>Bugs and feature requests are best raised as an issue on
      <a href="${REPOSITORY}/issues">GitHub</a>, where they are public and can
      be tracked. For anything you would rather not post publicly — anything
      involving a key, or a private repository — write to
      <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>
      <p>Never include an API key in an issue or an email. If you believe a
      key has been exposed, revoke it in your OpenAI account first, then save
      a new one on the settings page.</p>

      <h2>No review appeared on a pull request</h2>
      <ul>
        <li><strong>No key is set.</strong> The App comments to say so. Set one
        on the <a href="/api/settings">settings page</a>; only an account
        owner or organization admin can.</li>
        <li><strong>Every changed file was skipped.</strong> Generated output
        and lockfiles are skipped by default. The settings page shows the list
        in force and lets you change it.</li>
        <li><strong>The diffs were too large.</strong> Files above the size
        limit are skipped rather than truncated, which keeps a single huge
        file from consuming the whole request. Raise the limit on the settings
        page.</li>
        <li><strong>Your OpenAI key was rejected or out of quota.</strong>
        Reviews are billed to your own OpenAI account; check it has credit and
        that the key has not been revoked.</li>
      </ul>

      <h2>Reporting a security issue</h2>
      <p>Please report suspected vulnerabilities privately to
      <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> rather than in a
      public issue, and allow time for a fix before disclosing.</p>
    </section>

    <footer>
      <p><a href="/api/privacy">Privacy</a> · <a href="${REPOSITORY}">Source
      code</a></p>
    </footer>`,
    { indexable: true },
  );
