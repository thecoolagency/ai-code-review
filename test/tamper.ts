/**
 * Alter one character in the middle of a base64url field.
 *
 * Not the last character: when a field's byte length is not a multiple of
 * three, its final character carries bits that decoding discards, so changing
 * it can leave the decoded bytes identical. A tamper test written that way
 * passes or fails depending on the random IV, which looks like a missing
 * integrity check but is not one.
 */
export const tamperField = (field: string): string => {
  // A one-character field has nothing but its last character, so there is no
  // safe edit. Fail rather than return something that may decode unchanged and
  // leave a tamper test passing without testing anything.
  if (field.length < 2) {
    throw new Error('field is too short to tamper with meaningfully');
  }

  // (length - 1) / 2 rather than length / 2: at length 2 the latter picks
  // index 1, which is the final character and the very case this avoids.
  const at = Math.floor((field.length - 1) / 2);
  const replacement = field[at] === 'A' ? 'B' : 'A';

  return field.slice(0, at) + replacement + field.slice(at + 1);
};

/** Tamper with the ciphertext of a `v1.<iv>.<tag>.<ciphertext>` envelope. */
export const tamperEnvelope = (envelope: string): string => {
  const parts = envelope.split('.');

  if (parts.length !== 4) {
    throw new Error(`not an envelope: ${envelope.slice(0, 16)}…`);
  }

  parts[3] = tamperField(parts[3]);

  return parts.join('.');
};
