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
  const at = Math.floor(field.length / 2);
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
