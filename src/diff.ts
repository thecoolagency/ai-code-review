const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Finds a line in the post-image of a patch that a RIGHT-side review comment
 * can be anchored to, preferring the last added line and falling back to the
 * last context line.
 *
 * Returns null for patches with no post-image lines (a pure deletion), where
 * no RIGHT-side anchor exists.
 */
export const reviewAnchorLine = (patch: string): number | null => {
  let newLine = 0;
  let lastAdded: number | null = null;
  let lastContext: number | null = null;

  for (const line of patch.split('\n')) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      newLine = Number(header[1]);
      continue;
    }

    // Anything before the first hunk header (e.g. "diff --git" preamble) is
    // not part of a hunk and carries no line numbering.
    if (newLine === 0) {
      continue;
    }

    if (line.startsWith('+')) {
      lastAdded = newLine;
      newLine++;
    } else if (line.startsWith(' ')) {
      lastContext = newLine;
      newLine++;
    }
    // Deletions do not advance the post-image counter, and marker lines such
    // as "\ No newline at end of file" (plus the empty string produced by a
    // trailing newline) are not diff content at all.
  }

  return lastAdded ?? lastContext;
};
