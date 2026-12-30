import { HttpStatus } from '@nestjs/common';
import { type AccessTerms, cairoToday, type InstallmentTerms } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { offerOf } from '../domain/installments.js';

/** Refuses a price nobody could buy as it is set: its day has passed, or its parts do not fit. */
export function checkTerms(input: {
  pricePiasters: number;
  access: AccessTerms;
  installments: InstallmentTerms | null;
}): void {
  const { pricePiasters, access, installments } = input;
  const today = cairoToday();
  if (access.kind === 'UNTIL_DATE' && access.until < today) throw refused('access.until', 'PAST');
  // The last part would be due after access ends, or a part would be under a pound.
  if (installments && !offerOf(pricePiasters, access, installments, today)) {
    throw refused('installments.everyDays', 'TOO_HIGH');
  }
}

function refused(field: string, code: 'PAST' | 'TOO_HIGH'): AppError {
  return new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors: [{ field, code }] });
}
