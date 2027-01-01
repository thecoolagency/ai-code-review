import { Context, Probot } from 'probot';
import { isIgnored, resolveIgnoreList } from './ignore-defaults.js';
import { describeError } from './log.js';

import { Chat } from './chat.js';
import { reportConfigProblems } from './config-check.js';
import { reviewAnchorLine } from './diff.js';
import * as store from './store.js';

type ResolvedConfig = {
  chat: Chat;
  maxPatchLength: number;
  ignoreList: string[];
};

/** The events this App reviews on, as one type for the helpers below. */
type ReviewContext = Context<
  | 'pull_request.opened'
  | 'pull_request.reopened'
  | 'pull_request.ready_for_review'
  | 'pull_request.synchronize'
>;

const APP_PAGE = 'https://github.com/apps/codereview-ai-tca';

/**
 * Where a customer sets their own key. Falls back to the App's GitHub page
 * when the deployment has not been told its own URL, which is better than
 * linking nowhere.
 */
const settingsUrl = (): string => {
  // Trimmed: APP_BASE_URL=" " is truthy, and linked customers at
  // " /api/settings". config-check already treats it as unset.
  const base = process.env.APP_BASE_URL?.trim();

  return base ? `${base.replace(/\/$/, '')}/api/settings` : APP_PAGE;
};

/**
 * The default cap on a single file's patch, in characters.
 *
 * Chosen to be generous for code and ungenerous for everything else. A real
 * source file's diff is rarely past a few thousand characters; what runs to
 * six figures is lockfiles, minified bundles, generated clients and vendored
 * directories — exactly the files where a review is worthless and the bill is
 * largest. Roughly 25k tokens, so one such file is cents rather than
 * fractions of a cent, and a pull request full of them is real money.
 *
 * This is a default, not a judgement about any particular repository. Raise
 * it, lower it, or switch it off with MAX_PATCH_LENGTH.
 */
const DEFAULT_MAX_PATCH_LENGTH = 100_000;

/** Values that ask, in so many words, for no limit at all. */
const UNLIMITED = new Set(['unlimited', 'none', 'off', 'infinity']);

/**
 * The patch-size limit a value asks for.
 *
 * Every source goes through here — the environment and the settings store
 * alike. Parsed rather than coerced: `+'banana'` is NaN, and every comparison
 * with NaN is false, so a bad value would not raise the limit but remove it,
 * sending patches of any size to the API. Zero and negatives are refused for
 * the mirror-image reason: they would silently skip every file.
 *
 * Absent and invalid both fall back to DEFAULT_MAX_PATCH_LENGTH rather than
 * to no limit. Falling back to no limit made the two worst inputs — saying
 * nothing, and saying something wrong — produce the most expensive possible
 * behaviour, on the customer's own API key. A typo in a deployment variable
 * should not quietly become an open tab.
 *
 * No limit is still available, but it has to be asked for: MAX_PATCH_LENGTH
 * set to `unlimited`, `none`, `off` or `infinity`.
 */
const patchLimit = (
  raw: string | number | null | undefined,
  source: string,
): number => {
  // Trimmed before the blank check: '' meant "use the default" but '   '
  // fell through to Number('   '), which is 0, and was reported as an invalid
  // limit. Blank is blank however it is spelled. Raised on PR #6.
  const value = typeof raw === 'string' ? raw.trim() : raw;

  if (value === null || value === undefined || value === '') {
    return DEFAULT_MAX_PATCH_LENGTH;
  }

  if (typeof raw === 'string' && UNLIMITED.has(raw.trim().toLowerCase())) {
    return Infinity;
  }

  const parsed = Number(raw);

  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    // Name the source: an operator reading this needs to know whether to fix
    // a deployment variable or an installation's saved settings. Say what
    // was used instead, so the warning is not just a complaint.
    console.warn(
      `${source} is not a positive whole number, falling back to ` +
        `${DEFAULT_MAX_PATCH_LENGTH}: ${raw}`,
    );

    return DEFAULT_MAX_PATCH_LENGTH;
  }

  return parsed;
};

/**
 * Whether the deployment-wide OPENAI_API_KEY may be used to serve an
 * installation.
 *
 * On a multi-tenant deployment it must not be: it would silently bill the
 * operator for every customer's reviews and make the per-installation key
 * unreachable. Having a settings store configured is taken as the signal that
 * the deployment is multi-tenant, so the shared key is refused there unless
 * an operator opts in explicitly. Single-tenant deployments and the GitHub
 * Action have no store and are unaffected.
 */
const sharedKeyAllowed = (): boolean =>
  !store.isConfigured() || process.env.ALLOW_SHARED_KEY === 'true';

const postFallbackComment = (
  context: Context,
  filename: string,
  body: string,
) => {
  const repo = context.repo();

  return context.octokit.issues.createComment({
    repo: repo.repo,
    owner: repo.owner,
    issue_number: context.pullRequest().pull_number,
    body: `**\`${filename}\`**\n\n${body}`,
  });
};

export const robot = (app: Probot) => {
  // Say so, loudly and once, if the deployment is configured in a way that
  // cannot work. Every check is conditioned on DATABASE_URL, so this is
  // silent in the GitHub Action, which has no database and no settings page.
  reportConfigProblems();

  /**
   * Resolve the key and options for the installation this event belongs to.
   *
   * Order matters: the installation's own key wins, so a customer who sets
   * one is never served by somebody else's.
   */
  const loadConfig = async (
    context: ReviewContext,
  ): Promise<ResolvedConfig | null> => {
    const installationId = context.payload.installation?.id;
    let stored: store.InstallationSettings | null = null;

    if (store.isConfigured() && installationId) {
      try {
        stored = await store.getSettings(installationId);
      } catch (e) {
        // A store that is configured but unreachable is an operator problem,
        // not the customer's. Say so in the log and fall through rather than
        // telling them to set a key they have already set.
        console.error(
          `reading settings for installation ${installationId} failed`,
          describeError(e),
        );
        return null;
      }
    }

    // A stored key that is blank is unusable, not absent. ?? falls back only
    // for null and undefined, so '' reached new Chat('') and surfaced as an
    // authentication error from OpenAI rather than as the configuration
    // problem it is. The settings page rejects a blank key, so this is
    // reachable only by writing the row directly — the same narrow path as a
    // blanked ciphertext column.
    //
    // Deliberately NOT falling back to the shared key here, which is what the
    // review suggesting `||` would have done: that routes the installation's
    // reviews to the operator's account because its own key is unreadable,
    // the exact outcome the row binding exists to prevent. An installation
    // with an unusable key of its own is told to set one. Raised on PR #6.
    const storedKey = stored?.openaiApiKey?.trim();
    const apiKey =
      stored?.openaiApiKey === null || stored?.openaiApiKey === undefined
        ? sharedKeyAllowed()
          ? process.env.OPENAI_API_KEY?.trim()
          : undefined
        : storedKey;

    if (!apiKey) {
      await reportMissingKey(context);
      return null;
    }

    return {
      chat: new Chat(apiKey),
      // A stored limit is validated exactly like a configured one. The column
      // is an INTEGER so it cannot hold NaN, but nothing stops a zero or a
      // negative reaching it out of band, and either would skip every file.
      maxPatchLength:
        stored?.maxPatchLength != null
          ? patchLimit(
              stored.maxPatchLength,
              `the saved patch-size limit for installation ${installationId}`,
            )
          : patchLimit(process.env.MAX_PATCH_LENGTH, 'MAX_PATCH_LENGTH'),
      // Compare against null, not truthiness: a stored empty string means the
      // customer cleared the list and wants nothing ignored, which is not the
      // same as never having set one and inheriting the deployment's default.
      //
      // The default applies only when nothing is configured anywhere: no
      // stored list and no IGNORE. Either one replaces it entirely, so an
      // installation that wants a generated directory reviewed can have it.
      ignoreList: resolveIgnoreList(stored?.ignore),
    };
  };

  /**
   * Tell the customer how to set a key, staying quiet on `synchronize`.
   *
   * `synchronize` fires on each commit, and repeating this comment there
   * would bury the pull request in identical notices. That is the only case
   * suppressed: this is not idempotent, so a reopened pull request or a
   * redelivered webhook can still produce a second notice. Making it so would
   * mean searching the pull request's existing comments for a marker before
   * posting, which costs an API call on a path that is already the unhappy
   * one. Worth doing if duplicates turn out to annoy anyone in practice.
   */
  const reportMissingKey = async (context: ReviewContext) => {
    if (context.payload.action === 'synchronize') {
      console.log('no API key configured; staying quiet on synchronize');
      return;
    }

    const repo = context.repo();

    try {
      await context.octokit.issues.createComment({
        repo: repo.repo,
        owner: repo.owner,
        issue_number: context.pullRequest().pull_number,
        // The migration line earns its place: until this version the key was
        // read from the repository's OPENAI_API_KEY Actions variable, which is
        // what the old README told people to set. Without saying so, an
        // installation that did exactly that is told no key is set — which
        // from where they are standing is simply false, and sends them to
        // re-check a variable that is still sitting there being ignored.
        body:
          `No OpenAI API key is set for this installation, so there is nothing to review with.\n\n` +
          `An owner of this account can add one on the [settings page](${settingsUrl()}). The key is encrypted before it is stored, is never displayed again, and is deleted if the App is uninstalled.\n\n` +
          `_Upgrading from an earlier version? The \`OPENAI_API_KEY\` repository *Actions variable* is no longer read — a repository variable is visible to anyone who can see the repository's settings, which is the wrong place for a credential. Setting the key on the settings page replaces it._`,
      });
    } catch (e) {
      console.error(
        'could not post the missing-key comment',
        describeError(e),
      );
    }
  };

  // Forget a customer's key when they uninstall. Keeping credentials for an
  // installation that no longer exists would be indefensible, and the
  // privacy policy promises otherwise.
  app.on('installation.deleted', async (context) => {
    const installationId = context.payload.installation.id;

    if (!store.isConfigured()) {
      return;
    }

    try {
      await store.forgetInstallation(installationId);
      console.info(`forgot settings for installation ${installationId}`);
    } catch (e) {
      console.error(
        `could not forget settings for installation ${installationId}`,
        describeError(e),
      );

      // Rethrow. Swallowing this returned 200, so GitHub recorded the
      // delivery as succeeded and the customer's key stayed in the database
      // with nothing left to prompt another attempt — the one failure mode
      // the privacy promise cannot afford. Throwing makes Probot answer 500,
      // which GitHub records as a failed delivery.
      //
      // Be clear about what that does and does not buy. GitHub does NOT
      // retry a failed delivery on its own; the documentation is explicit
      // that failed deliveries are not automatically redelivered. What a 500
      // gets is a delivery recorded as failed, visible under the App's
      // Advanced settings and redeliverable for three days, by hand or by a
      // scheduled job calling POST /app/hook/deliveries/{id}/attempts. So
      // this turns a silent permanent leak into a recorded, recoverable one
      // — which is worth having, but is not deletion on its own. Nothing
      // redelivers within those three days unless someone sets that up.
      throw e;
    }
  });

  // GitHub requires a Marketplace listing to subscribe to the purchase events,
  // so that the publisher learns about plan changes and cancellations. A
  // free-only listing has no billing to run, so this records the event and
  // nothing more.
  //
  // What it deliberately does NOT do is touch stored settings. A Marketplace
  // cancellation is not an uninstall: the customer can cancel a plan and keep
  // the App installed, and deleting their key here would break a working
  // installation. Key deletion belongs to installation.deleted above, which is
  // the event that actually means the App is gone.
  app.on(
    [
      'marketplace_purchase.purchased',
      'marketplace_purchase.changed',
      'marketplace_purchase.cancelled',
      'marketplace_purchase.pending_change',
      'marketplace_purchase.pending_change_cancelled',
    ],
    async (context) => {
      const { action, marketplace_purchase: purchase } = context.payload;

      // The account login and plan are the whole point of the notification:
      // without them the publisher knows a plan changed but not whose. Nothing
      // else from the payload is recorded, and the privacy policy says so.
      //
      // Every field is read defensively even though the webhook types mark
      // account and plan as required, because of what throwing here would
      // cost. This handler does nothing but log. If a payload ever arrived
      // without one of these, an unguarded read would throw, Probot would
      // answer 500, and — as the installation.deleted comment above spells
      // out — GitHub does not redeliver a failed delivery on its own. So the
      // publisher would permanently lose the notification of a plan change in
      // exchange for one log line being complete. A degraded line that says
      // `unknown` is strictly better than no line at all.
      //
      // An earlier version guarded plan and not account, which was the worst
      // of both: it implied the field could be missing while leaving the
      // neighbouring read able to throw. Raised in review on PR #13.
      const account = purchase?.account;

      console.info(
        `marketplace ${action ?? 'unknown'}: ${account?.login ?? 'unknown'} ` +
          `(${account?.type ?? 'unknown'}) on plan ` +
          `${purchase?.plan?.name ?? 'unknown'}`,
      );
    },
  );

  app.on(
    [
      'pull_request.opened',
      // A reopen carries no new commit, so without this nothing would ever
      // fire for it. ready_for_review matters because a pull request opened
      // as a draft is rejected by the draft check below, and the only other
      // event it would get is synchronize — meaning a draft marked ready
      // went unreviewed unless someone happened to push again.
      'pull_request.reopened',
      'pull_request.ready_for_review',
      'pull_request.synchronize',
    ],
    async (context) => {
      const repo = context.repo();
      const pull_request = context.payload.pull_request;

      // Check the payload before spending a database round trip or a comment
      // on a pull request that is not eligible for review at all.
      if (
        pull_request.state === 'closed' ||
        pull_request.locked ||
        pull_request.draft
      ) {
        console.log('invalid event payload');
        return 'invalid event payload';
      }

      const target_label = process.env.TARGET_LABEL;
      if (
        target_label &&
        (!pull_request.labels?.length ||
          pull_request.labels.every((label) => label.name !== target_label))
      ) {
        console.log('no target label attached');
        return 'no target label attached';
      }

      const config = await loadConfig(context);

      if (!config) {
        console.log('no review configuration available for this installation');
        return 'no chat';
      }

      const { chat, maxPatchLength, ignoreList } = config;

      const data = await context.octokit.repos.compareCommits({
        owner: repo.owner,
        repo: repo.repo,
        base: context.payload.pull_request.base.sha,
        head: context.payload.pull_request.head.sha,
      });

      let { files: changedFiles, commits } = data.data;

      if (context.payload.action === 'synchronize' && commits.length >= 2) {
        const {
          data: { files },
        } = await context.octokit.repos.compareCommits({
          owner: repo.owner,
          repo: repo.repo,
          base: commits[commits.length - 2].sha,
          head: commits[commits.length - 1].sha,
        });

        const filesNames = files?.map((file) => file.filename) || [];
        changedFiles = changedFiles?.filter((file) =>
          filesNames.includes(file.filename),
        );
      }

      changedFiles = changedFiles?.filter(
        (file) => !isIgnored(file.filename, ignoreList),
      );

      if (!changedFiles?.length) {
        console.log('no change found');
        return 'no change';
      }

      console.time('gpt cost');

      for (let i = 0; i < changedFiles.length; i++) {
        const file = changedFiles[i];
        const patch = file.patch || '';

        if (file.status !== 'modified' && file.status !== 'added') {
          continue;
        }

        if (!patch || patch.length > maxPatchLength) {
          console.log(`${file.filename} skipped because its diff is too large`);
          continue;
        }
        try {
          const res = await chat?.codeReview(patch);

          if (!res) {
            continue;
          }

          const line = reviewAnchorLine(patch);

          if (line === null) {
            await postFallbackComment(context, file.filename, res);
            continue;
          }

          try {
            await context.octokit.pulls.createReviewComment({
              repo: repo.repo,
              owner: repo.owner,
              pull_number: context.pullRequest().pull_number,
              commit_id: context.payload.pull_request.head.sha,
              path: file.filename,
              body: res,
              line,
              side: 'RIGHT',
            });
          } catch (e) {
            // An anchored comment can still be rejected (for example when the
            // head moved on between the compare and the write). Falling back
            // to a plain PR comment keeps the review rather than dropping it.
            console.error(
              `anchored comment for ${file.filename} failed, falling back`,
              describeError(e),
            );
            await postFallbackComment(context, file.filename, res);
          }
        } catch (e) {
          console.error(`review ${file.filename} failed`, describeError(e));
        }
      }

      console.timeEnd('gpt cost');
      console.info(
        'successfully reviewed',
        context.payload.pull_request.html_url,
      );

      return 'success';
    },
  );
};
