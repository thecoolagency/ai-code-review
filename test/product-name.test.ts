import { readFileSync } from 'fs';
import { PRODUCT_NAME } from '../src/page-shell';

/**
 * The name has to be the same in four places a customer can reach: the
 * Action's Marketplace entry, the listing, the README, and the pages the App
 * serves. It drifted once, when a rename touched action.yml and left the
 * other three behind, so a customer arriving from the Marketplace met one
 * name on the entry and another on the page.
 *
 * action.yml and the Markdown cannot import the constant, so this asserts
 * they agree with it. A comment asking people to keep them aligned is what
 * was there before, and it did not work.
 *
 * Nothing below spells the name out. An earlier version of the hardcoding
 * guard searched for the literal `Patchwatch`, which made the guard itself
 * the thing it was guarding against: the next rename would have left it
 * searching for a name no longer in use, passing while catching nothing.
 */
describe('the product name is the same everywhere', () => {
  test('action.yml matches PRODUCT_NAME', () => {
    const yml = readFileSync('action.yml', 'utf8');
    const name = /^name:\s*(.+)$/m.exec(yml)?.[1].trim().replace(/^['"]|['"]$/g, '');
    expect(name).toBe(PRODUCT_NAME);
  });

  test('the README heading matches PRODUCT_NAME', () => {
    const heading = /^# (.+)$/m.exec(readFileSync('README.md', 'utf8'))?.[1].trim();
    expect(heading).toBe(PRODUCT_NAME);
  });

  test('the listing name field matches PRODUCT_NAME', () => {
    const listing = readFileSync('docs/marketplace-listing.md', 'utf8');
    const field = /^## Listing name\n[\s\S]*?^```\n(.+?)\n```/m.exec(listing)?.[1].trim();
    expect(field).toBe(PRODUCT_NAME);
  });

  test('no page hardcodes a name instead of using the constant', () => {
    // The pages build their titles from PRODUCT_NAME. A literal is how the
    // drift happened, so fail on one rather than wait to be told.
    //
    // Both the whole name and its distinctive last word are derived from the
    // constant, never written out. The last word matters on its own: the
    // drift that actually happened left the pages saying the bare product
    // word while action.yml carried the prefixed form.
    const fragments = [PRODUCT_NAME, PRODUCT_NAME.split(' ').at(-1)!];

    for (const file of ['src/settings-page.ts', 'src/policy-pages.ts']) {
      const text = readFileSync(file, 'utf8');
      for (const fragment of fragments) {
        expect({ file, fragment, found: text.includes(fragment) }).toEqual({
          file,
          fragment,
          found: false,
        });
      }
    }
  });

  // Guard the guard: a regex that matched nothing would make three of the
  // tests above compare undefined with undefined and pass.
  test('the extractors actually find something', () => {
    expect(PRODUCT_NAME.length).toBeGreaterThan(0);
    expect(readFileSync('action.yml', 'utf8')).toMatch(/^name:\s*\S/m);
    expect(readFileSync('README.md', 'utf8')).toMatch(/^# \S/m);
    expect(readFileSync('docs/marketplace-listing.md', 'utf8')).toMatch(
      /^## Listing name\n/m,
    );
  });
});
