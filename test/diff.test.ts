import { reviewAnchorLine } from '../src/diff';

describe('reviewAnchorLine', () => {
  test('anchors to the last added line of a single hunk', () => {
    const patch = [
      '@@ -1,3 +1,4 @@',
      ' line one',
      '+line two',
      ' line three',
    ].join('\n');

    // +1 "line one", +2 "line two" (added), +3 "line three"
    expect(reviewAnchorLine(patch)).toBe(2);
  });

  test('respects the starting line of the hunk header', () => {
    const patch = ['@@ -40,3 +40,4 @@', ' ctx', '+added', ' ctx'].join('\n');

    expect(reviewAnchorLine(patch)).toBe(41);
  });

  test('is unaffected by a trailing newline', () => {
    const withNewline = '@@ -1,2 +1,3 @@\n ctx\n+added\n';
    const withoutNewline = '@@ -1,2 +1,3 @@\n ctx\n+added';

    expect(reviewAnchorLine(withNewline)).toBe(2);
    expect(reviewAnchorLine(withNewline)).toBe(
      reviewAnchorLine(withoutNewline)
    );
  });

  test('does not count deletions toward post-image line numbers', () => {
    const patch = [
      '@@ -1,4 +1,3 @@',
      ' keep',
      '-removed one',
      '-removed two',
      '+added',
    ].join('\n');

    // "keep" is +1; the two deletions do not advance; "added" is +2.
    expect(reviewAnchorLine(patch)).toBe(2);
  });

  test('anchors in the final hunk of a multi-hunk patch', () => {
    const patch = [
      '@@ -1,3 +1,3 @@',
      ' a',
      '+b',
      ' c',
      '@@ -20,3 +20,4 @@',
      ' x',
      ' y',
      '+z',
    ].join('\n');

    // Second hunk restarts numbering at 20: x=20, y=21, z=22.
    expect(reviewAnchorLine(patch)).toBe(22);
  });

  test('ignores the no-newline marker', () => {
    const patch = [
      '@@ -1,2 +1,2 @@',
      ' ctx',
      '+added',
      '\\ No newline at end of file',
    ].join('\n');

    expect(reviewAnchorLine(patch)).toBe(2);
  });

  test('falls back to the last context line when nothing was added', () => {
    const patch = ['@@ -1,3 +1,2 @@', ' keep one', '-removed', ' keep two'].join(
      '\n'
    );

    // keep one = 1, removal does not advance, keep two = 2.
    expect(reviewAnchorLine(patch)).toBe(2);
  });

  test('returns null for a patch with no post-image lines', () => {
    const patch = ['@@ -1,2 +0,0 @@', '-gone one', '-gone two'].join('\n');

    expect(reviewAnchorLine(patch)).toBeNull();
  });

  test('returns null for an empty patch', () => {
    expect(reviewAnchorLine('')).toBeNull();
  });

  test('ignores content before the first hunk header', () => {
    const patch = [
      'diff --git a/f.ts b/f.ts',
      '--- a/f.ts',
      '+++ b/f.ts',
      '@@ -1,1 +1,2 @@',
      ' ctx',
      '+added',
    ].join('\n');

    // The "+++ b/f.ts" preamble line must not be counted as an addition.
    expect(reviewAnchorLine(patch)).toBe(2);
  });

  test('handles a newly added file', () => {
    const patch = ['@@ -0,0 +1,3 @@', '+one', '+two', '+three'].join('\n');

    expect(reviewAnchorLine(patch)).toBe(3);
  });

  test('handles single-line hunk headers without counts', () => {
    const patch = ['@@ -5 +5 @@', '-old', '+new'].join('\n');

    expect(reviewAnchorLine(patch)).toBe(5);
  });
});
