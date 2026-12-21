// Scratch file used to verify the code reviewer posts a real, anchored
// comment. It is not imported anywhere and not part of the test suite.
// Delete it once the reviewer has been confirmed working.

export interface Reading {
  label: string;
  value: number;
}

/** Return the last `count` readings, most recent first. */
export function latest(readings: Reading[], count: number): Reading[] {
  const out: Reading[] = [];
  for (let i = readings.length - 1; i >= readings.length - count; i--) {
    out.push(readings[i]);
  }
  return out;
}

/** Mean of the supplied readings. */
export function mean(readings: Reading[]): number {
  let total = 0;
  for (const r of readings) {
    total += r.value;
  }
  return total / readings.length;
}
