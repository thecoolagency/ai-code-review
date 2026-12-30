/**
 * Temporary verification artifact for the bring-your-own-key cutover.
 *
 * This exists only to give the App a diff to review, so that a review
 * posting at all proves the whole chain: webhook delivery, decrypting the
 * installation's stored key, and calling OpenAI with it. Nothing imports
 * this file. It goes away with the branch.
 */

/** Returns the item at the given position, counting from one. */
export const nth = <T>(items: T[], position: number): T => items[position];
