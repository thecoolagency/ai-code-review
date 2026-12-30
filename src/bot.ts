import { Context, Probot } from 'probot';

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
 * One path per line, trimmed, blanks dropped.
 *
 * Shared by the environment and the settings store so the two cannot drift.
 * Splitting on /\r?\n/ and trimming matters for the environment in
 * particular: a list pasted with Windows line endings used to yield entries
 * ending in \r, which match no repository path, so the whole list silently
 * did nothing while appearing to be set.
 */
const parseIgnoreList = (raw: string): string[] =>
  raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

const envIgnoreList = (): string[] =>
  parseIgnoreList(process.env.IGNORE || process.env.ignore || '');

/**
 * What to skip when an installation has configured nothing at all.
 *
 * Generated output is the worst thing this bot can spend a review on. It is
 * large, so it consumes the patch budget that real changes need; it is not
 * written by hand, so a finding in it is not actionable; and it changes
 * wholesale with every build, so it dominates the diff. This repository
 * watched the bot review its own 7.8 MB committed bundle and post findings
 * about it, having mistaken a generated file for source.
 *
 * These are directories and lockfiles whose contents are produced by a tool
 * in essentially every ecosystem, so skipping them costs a new installation
 * nothing and saves it the tokens. Anything specific to one project, such as
 * this repository's own `action/`, belongs in that project's settings rather
 * than here.
 *
 * Deliberately NOT applied when a list is configured. An explicit list
 * replaces this one, and a stored empty string still means "ignore nothing",
 * so an installation can always opt out of every entry here.
 */
export const DEFAULT_IGNORE_LIST: readonly string[] = [
  'node_modules/',
  'dist/',
  'build/',
  'vendor/',
  'coverage/',
  '.next/',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
];

/**
 * The list in force for an installation, given whatever it has stored.
 *
 * Kept as one function because the precedence is the whole point and was
 * previously spread across the call site: a stored list wins, then IGNORE,
 * then the built-in default. Only the last step is new.
 */
const resolveIgnoreList = (stored: string | null | undefined): string[] => {
  if (stored != null) {
    return parseIgnoreList(stored);
  }

  const fromEnv = envIgnoreList();

  return fromEnv.length > 0 ? fromEnv : [...DEFAULT_IGNORE_LIST];
};

/**
 * Whether a changed file is covered by the ignore list.
 *
 * An entry matches a path exactly, except one ending in `/`, which matches
 * everything beneath that directory. Exact matching alone cannot express
 * "skip this generated directory": this repository's own `action/` holds
 * twenty-odd build artefacts whose names change with the bundle, so listing
 * each is both unreadable and stale after the next build — and the bot
 * reviewing its own committed bundle is most of the review traffic here.
 *
 * A trailing slash is safe to give this meaning because no file's path ends
 * in one, so no list that already worked changes meaning.
 */
const isIgnored = (filename: string, ignoreList: string[]): boolean =>
  ignoreList.some((entry) =>
    entry.endsWith('/') ? filename.startsWith(entry) : filename === entry,
  );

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
          e,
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
      console.error('could not post the missing-key comment', e);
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
        e,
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
              e,
            );
            await postFallbackComment(context, file.filename, res);
          }
        } catch (e) {
          console.error(`review ${file.filename} failed`, e);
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
