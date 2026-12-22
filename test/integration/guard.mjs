/**
 * Refuse to run a destructive integration check against a real database.
 *
 * Both integration scripts write and delete rows for fixed installation ids,
 * so pointing one at a database that serves real installations would destroy
 * their saved settings. Shared rather than copied into each script: a guard
 * that exists in one of two places is the failure this repository keeps
 * repeating.
 */

const TEST_DB = /(^|[^a-z])(test|tmp|local|dev|ci)([^a-z]|$)/i;

/**
 * Exit unless DATABASE_URL names a throwaway database.
 *
 * `ids` is only for the message, so an operator who sees the refusal knows
 * what would have been written.
 */
export const requireThrowawayDatabase = (ids) => {
  if (process.env.ALLOW_DESTRUCTIVE_TEST === 'true') {
    return;
  }

  let dbName = '';

  try {
    dbName = decodeURIComponent(
      new URL(process.env.DATABASE_URL).pathname.slice(1),
    );
  } catch {
    // An unparseable URL is not a database name that can be vouched for, so
    // it falls through to the refusal below rather than being waved past.
  }

  if (TEST_DB.test(dbName)) {
    return;
  }

  console.error(
    `refusing to run against database ${dbName || '(unparseable DATABASE_URL)'}:\n` +
      `  this check writes and deletes rows for installation ${ids}.\n` +
      '  Point it at a throwaway database whose name contains test/tmp/local/dev/ci,\n' +
      '  or set ALLOW_DESTRUCTIVE_TEST=true if you are certain.',
  );
  process.exit(1);
};
