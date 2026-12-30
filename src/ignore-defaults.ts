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

const envIgnoreList = (): string[] =>
  parseIgnoreList(process.env.IGNORE || process.env.ignore || '');


/**
 * The list in force for an installation, given whatever it has stored.
 *
 * Kept as one function because the precedence is the whole point and was
 * previously spread across the call site: a stored list wins, then IGNORE,
 * then the built-in default. Only the last step is new.
 */
export const resolveIgnoreList = (stored: string | null | undefined): string[] => {
  if (stored != null) {
    return parseIgnoreList(stored);
  }

  const fromEnv = envIgnoreList();

  return fromEnv.length > 0 ? fromEnv : [...DEFAULT_IGNORE_LIST];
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
