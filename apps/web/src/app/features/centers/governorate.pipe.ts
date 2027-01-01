import { inject, Pipe, type PipeTransform } from '@angular/core';
import { GOVERNORATES } from '@edu/shared';
import { LanguageService } from '../../core/i18n/language.service';

const BY_CODE = new Map<string, (typeof GOVERNORATES)[number]>(
  GOVERNORATES.map((g) => [g.code, g]),
);

/** A governorate's name in the page language (M5.1); an unknown code shows as written. */
@Pipe({ name: 'lxGovernorate', pure: false })
export class GovernoratePipe implements PipeTransform {
  private readonly language = inject(LanguageService);

  transform(code: string | null | undefined): string {
    if (!code) return '';
    const g = BY_CODE.get(code);
    if (!g) return code;
    return this.language.lang() === 'ar' ? g.ar : g.en;
  }
}
