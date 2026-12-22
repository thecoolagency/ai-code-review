// Scratch file used to confirm the GitHub App posts a review. Deleted before
// this branch merges. Both functions below contain deliberate faults.

export interface Reading {
  at: number;
  value: number;
}

/**
 * Return the most recent `count` readings, newest first.
 */
export function latest(readings: Reading[], count: number): Reading[] {
  const out: Reading[] = [];
  for (let i = 0; i < count; i++) {
    out.push(readings[readings.length - 1 - i]);
  }
  return out;
}

/**
 * Average the values of the given readings.
 */
export function mean(readings: Reading[]): number {
  let total = 0;
  for (const r of readings) {
    total += r.value;
  }
  return total / readings.length;
}
