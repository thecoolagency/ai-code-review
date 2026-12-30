import { DEFAULT_IGNORE_TEXT } from '../src/ignore-defaults';
import { type InstallationView, settingsPage } from '../src/settings-page';

/**
 * The ignore field decides whether the built-in default applies, so what the
 * form puts in the box is load-bearing rather than cosmetic.
 *
 * Before this, the form always submitted the field and an untouched box
 * submitted an empty string, which the handler stored as an empty override
 * meaning "skip nothing". Saving nothing but an API key therefore opted every
 * hosted installation out of the default without anyone choosing that - the
 * App reviewed its own 7.8 MB committed bundle as a result. Pre-filling makes
 * the effective list visible and leaves an empty box meaning one thing only.
 */

const view = (
  over: Partial<InstallationView> = {},
): InstallationView[] => [
  {
    id: 42,
    account: 'acme',
    targetType: 'Organization',
    hasKey: false,
    maxPatchLength: null,
    ignore: null,
    ...over,
  },
];

const ignoreBox = (html: string): string => {
  const match = html.match(/<textarea[^>]*name="ignore"[^>]*>([\s\S]*?)<\/textarea>/);

  if (match === null) {
    throw new Error('the ignore textarea is not in the page');
  }

  return match[1];
};

describe('the ignore field pre-fills with the default', () => {
  test('an installation that has stored nothing sees the default list', () => {
    const box = ignoreBox(settingsPage('acme', view()));

    expect(box).toContain('node_modules/');
    expect(box).toContain('package-lock.json');
    expect(box.trim()).toBe(DEFAULT_IGNORE_TEXT);
  });

  /**
   * A stored empty string is a choice the customer made: they emptied the box
   * and saved. Showing the default back would overwrite that choice on their
   * next save, which is the same bug in the opposite direction.
   */
  test('a stored empty list stays empty, because that was chosen', () => {
    const box = ignoreBox(settingsPage('acme', view({ ignore: '' })));

    expect(box.trim()).toBe('');
  });

  /**
   * A deployment that sets IGNORE has that list in force, so showing the
   * built-in one both misreports what is happening and, on save, replaces
   * the operator's list with a different one nobody chose. Measured before
   * the fix: with IGNORE set to "secrets/", the box showed the built-in
   * list.
   */
  test('an inherited IGNORE is shown, not the built-in default', () => {
    const saved = process.env.IGNORE;
    process.env.IGNORE = 'secrets/\ninternal/';

    try {
      const box = ignoreBox(settingsPage('acme', view()));

      expect(box.trim()).toBe('secrets/\ninternal/');
      expect(box).not.toContain('node_modules/');
    } finally {
      if (saved === undefined) {
        delete process.env.IGNORE;
      } else {
        process.env.IGNORE = saved;
      }
    }
  });

  test('a stored list is shown as stored, not merged with the default', () => {
    const box = ignoreBox(settingsPage('acme', view({ ignore: 'secrets/' })));

    expect(box.trim()).toBe('secrets/');
    expect(box).not.toContain('node_modules/');
  });
});
