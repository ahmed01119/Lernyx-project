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

// Spelled out in Arabic: Intl's short forms there (م.ب، غ.ب) are not what people write.
const BYTE_UNITS = {
  ar: ['بايت', 'كيلوبايت', 'ميجابايت', 'جيجابايت'],
  en: ['B', 'KB', 'MB', 'GB'],
} as const;

/** A file size, e.g. "1.2 GB" / «1.2 جيجابايت», in the active language (D69 digits). */
@Pipe({ name: 'lxBytes', pure: false })
export class LxBytesPipe implements PipeTransform {
  private readonly language = inject(LanguageService);

  transform(bytes: number | null | undefined): string {
    if (bytes == null) return '';
    const units = BYTE_UNITS[this.language.lang()];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit++;
    }
    const digits = unit >= 2 ? 1 : 0;
    return `${this.language.formatNumber(value, { maximumFractionDigits: digits })} ${units[unit]}`;
  }
}

/** A video length as h:mm:ss or m:ss. Digits are the same in both languages. */
@Pipe({ name: 'lxDuration' })
export class LxDurationPipe implements PipeTransform {
  transform(seconds: number | null | undefined): string {
    if (seconds == null) return '';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }
}
