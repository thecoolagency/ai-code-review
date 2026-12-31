/**
 * What to skip when an installation has configured nothing at all.
 *
 * Its own module because two very different places need it and neither
 * should drag the other in: src/bot.ts decides what to review, and
 * src/settings-page.ts shows the list in the form. Importing bot.ts into the
 * settings page would pull Probot and the whole review path into a page that
 * renders HTML.
 *
 * These are common generated and dependency paths rather than strictly
 * generated output - vendor/ in particular often holds deliberately
 * committed dependencies. Reviewing any of them is a poor use of the budget:
 * large enough to crowd out the real changes, not written by hand so a
 * finding is not actionable, and mostly replaced wholesale by the next
 * build. This repository watched the App review its own 7.8 MB committed
 * bundle and post findings about it.
 *
 * Matched from the repository root like every other entry, so a monorepo's
 * packages/web/dist/ is NOT covered and belongs in that project's settings.
 * Paths specific to one project, such as this repository's own action/,
 * likewise stay out of here.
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
 * The same list as the settings form holds it, one path per line.
 *
 * The form pre-fills with this when an installation has stored nothing, so
 * what will be skipped is visible in the product rather than only in the
 * README - and so that an empty box unambiguously means "skip nothing".
 * Without it, a first save of nothing but an API key submitted an empty
 * ignore field, which stored an empty override and silently opted every
 * hosted installation out of this list.
 */
export const DEFAULT_IGNORE_TEXT = DEFAULT_IGNORE_LIST.join('\n');

/**
 * One path per line, trimmed, blanks dropped.
 *
 * Shared by the environment and the settings store so the two cannot drift.
 * Splitting on /\r?\n/ and trimming matters for the environment in
 * particular: a list pasted with Windows line endings used to yield entries
 * ending in \r, which match no repository path, so the whole list silently
 * did nothing while appearing to be set.
 */
export const parseIgnoreList = (raw: string): string[] =>
  raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

/**
 * Values that ask, in so many words, for nothing to be skipped.
 *
 * Saved settings can express "review everything" by storing an empty string,
 * because the store keeps empty and absent apart. An environment variable
 * cannot: IGNORE='' and an unset IGNORE are indistinguishable once read
 * through `||`, and treating blank as "skip nothing" would mean a variable
 * that failed to interpolate silently disabled the default. So the intent
 * has to be spelled out.
 *
 * `everything` used to be accepted here too, and it was a trap: in a variable
 * called IGNORE, "everything" reads as "ignore everything" while it did the
 * exact opposite, so a reader who trusted it could widen the review to a
 * whole monorepo and pay for it. Every value below reads the same way round
 * as it behaves - they all complete "ignore ___". Raised in review on PR #10.
 *
 * These are deliberately not MAX_PATCH_LENGTH's sentinels, which are
 * `unlimited`, `none`, `off` and `infinity`. The two overlap at `none` and
 * `off` and are not the same set: `unlimited` and `infinity` describe a
 * number with no ceiling and mean nothing applied to a list of paths.
 *
 * This matters for container and CI deployments, where environment variables
 * are the only configuration surface and no settings page is reachable.
 */
const SKIP_NOTHING = new Set(['none', 'off', 'nothing']);

/**
 * The deployment-wide list, or [] when IGNORE asks for nothing to be
 * skipped, or null when it says nothing at all.
 *
 * Three outcomes rather than two: [] and null both have no entries, but []
 * is a decision that must stop the fallback to the built-in default, and
 * null must not.
 */
const envIgnoreList = (): string[] | null => {
  const raw = process.env.IGNORE ?? process.env.ignore;

  if (raw == null || raw.trim() === '') {
    return null;
  }

  if (SKIP_NOTHING.has(raw.trim().toLowerCase())) {
    return [];
  }

  // Any other non-blank value is a list. It cannot be checked for sense:
  // a list whose entries match no path in the repository is indistinguishable
  // from a typo, and both review everything. That was already true of IGNORE
  // before the sentinel existed; what the sentinel adds is a way to mean it
  // on purpose. Blank is the one case kept out of this, because a variable
  // that failed to interpolate should not read as a decision.
  return parseIgnoreList(raw);
};

/**
 * The list in force for an installation, given whatever it has stored.
 *
 * Kept as one function because the precedence is the whole point and was
 * previously spread across the call site: a stored list wins, then IGNORE,
 * then the built-in default.
 *
 * Each step can say "skip nothing" and be obeyed: a stored empty string, or
 * IGNORE set to none/off. What cannot say it is a blank IGNORE, which reads
 * as unset.
 */
export const resolveIgnoreList = (stored: string | null | undefined): string[] => {
  if (stored != null) {
    return parseIgnoreList(stored);
  }

  return envIgnoreList() ?? [...DEFAULT_IGNORE_LIST];
};

/**
 * The list an installation inherits when it has stored nothing, as the
 * settings form shows it.
 *
 * It has to be whatever resolveIgnoreList would actually use, not the
 * built-in default: a deployment that sets IGNORE has that list in force,
 * and a form showing the built-in one instead both misreports what is
 * happening and, on save, replaces the operator's list with a different one
 * that nobody chose. Found by the review on PR #9 after the pre-fill landed,
 * and measured - with IGNORE set to "secrets/" the box showed the built-in
 * list.
 */
export const inheritedIgnoreText = (): string =>
  resolveIgnoreList(null).join('\n');

/**
 * Whether one ignore entry covers one changed path.
 *
 * Matching is by path segment, at any depth. `dist/` covers `dist/app.js`
 * and `packages/web/dist/app.js` alike; `package-lock.json` covers the one
 * at the root and `frontend/package-lock.json`. Before this, matching was
 * anchored to the repository root, which made the built-in default miss
 * exactly the repositories that most need it: in a monorepo every generated
 * directory lives under a workspace, so `dist/` skipped nothing at all while
 * appearing to be configured. Measured before the change - `dist/app.js` was
 * skipped and `packages/web/dist/app.js` was reviewed.
 *
 * A leading `/` anchors an entry to the root, for the case where only the
 * top-level directory is meant. `/dist/` covers `dist/app.js` and nothing
 * nested. No path in a repository starts with `/`, so no list that already
 * worked can have used that form, and nothing silently changes meaning.
 *
 * The comparison is on segment boundaries rather than a bare substring, so
 * `dist/` does not match `distribution/notes.ts` or `mydist/app.js`, and
 * `package-lock.json` does not match `my-package-lock.json`. There is still
 * no glob support: an entry is a literal path or directory, never a pattern.
 */
const covers = (filename: string, entry: string): boolean => {
  if (entry.startsWith('/')) {
    const anchored = entry.slice(1);

    return anchored.endsWith('/')
      ? filename.startsWith(anchored)
      : filename === anchored;
  }

  if (entry.endsWith('/')) {
    return filename.startsWith(entry) || filename.includes(`/${entry}`);
  }

  return filename === entry || filename.endsWith(`/${entry}`);
};

/** Whether a changed file is covered by the ignore list. */
export const isIgnored = (filename: string, ignoreList: string[]): boolean =>
  ignoreList.some((entry) => covers(filename, entry));
