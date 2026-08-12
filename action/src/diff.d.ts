/**
 * Finds a line in the post-image of a patch that a RIGHT-side review comment
 * can be anchored to, preferring the last added line and falling back to the
 * last context line.
 *
 * Returns null for patches with no post-image lines (a pure deletion), where
 * no RIGHT-side anchor exists.
 */
export declare const reviewAnchorLine: (patch: string) => number | null;
