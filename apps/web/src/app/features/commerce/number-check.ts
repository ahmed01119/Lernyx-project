/** The field error code of a whole number typed in a form, or null when it is within the range. */
export const wholeBetween = (value: string, min: number, max: number): string | null => {
  if (!value) return 'REQUIRED';
  const n = Number(value);
  if (!Number.isInteger(n)) return 'INVALID';
  if (n < min) return 'TOO_LOW';
  return n > max ? 'TOO_HIGH' : null;
};
