/** True when a query failed on a unique index (PostgreSQL 23505), also when wrapped by Drizzle. */
export function isUniqueViolation(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause;
  return (cause?.code ?? (error as { code?: string }).code) === '23505';
}

/** The constraint or index a failed query broke, also when wrapped by Drizzle. */
export function violatedConstraint(error: unknown): string | undefined {
  const cause = (error as { cause?: { constraint?: string } }).cause;
  return cause?.constraint ?? (error as { constraint?: string }).constraint;
}

/** True when a query broke an exclusion constraint (PostgreSQL 23P01), also when wrapped. */
export function isExclusionViolation(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause;
  return (cause?.code ?? (error as { code?: string }).code) === '23P01';
}
