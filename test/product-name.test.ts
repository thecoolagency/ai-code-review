import { readFileSync } from 'fs';
import { PRODUCT_NAME } from '../src/page-shell';

/**
 * The name has to be the same in four places a customer can reach: the
 * Action's Marketplace entry, the listing, the README, and the pages the App
 * serves. It drifted once — action.yml was renamed to "TCA Patchwatch" and
 * the other three were left saying "Patchwatch" — so a customer arriving
 * from the Marketplace met one name on the entry and another on the page.
 *
 * action.yml and the Markdown cannot import the constant, so this asserts
 * they agree with it. A comment asking people to keep them aligned is what
 * was there before, and it did not work.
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
    // The pages build their titles from PRODUCT_NAME. A literal here is how
    // the drift happened, so fail on one rather than wait to be told.
    for (const file of ['src/settings-page.ts', 'src/policy-pages.ts']) {
      const text = readFileSync(file, 'utf8');
      expect({ file, hits: [...text.matchAll(/Patchwatch/g)].length }).toEqual({
        file,
        hits: 0,
      });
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
