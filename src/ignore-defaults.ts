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
