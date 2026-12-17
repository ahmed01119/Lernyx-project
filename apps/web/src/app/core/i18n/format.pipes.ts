import { inject, Pipe, type PipeTransform } from '@angular/core';
import { LanguageService } from './language.service';

/** Formats a number in the active language with Western digits (D69). */
@Pipe({ name: 'lxNumber', pure: false })
export class LxNumberPipe implements PipeTransform {
  private readonly language = inject(LanguageService);

  transform(value: number | null | undefined, options?: Intl.NumberFormatOptions): string {
    return value == null ? '' : this.language.formatNumber(value, options);
  }
}

/** Formats a date in the active language with Western digits (D69). */
@Pipe({ name: 'lxDate', pure: false })
export class LxDatePipe implements PipeTransform {
  private readonly language = inject(LanguageService);

  transform(value: string | Date | null | undefined, options?: Intl.DateTimeFormatOptions): string {
    return value == null ? '' : this.language.formatDate(value, options);
  }
}
