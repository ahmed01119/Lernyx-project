import { inject, Pipe, type PipeTransform } from '@angular/core';
import { WEEK_ORDER } from '@edu/shared';
import { LanguageService } from '../../core/i18n/language.service';

// Weekly times of groups (M5.3): a day of the week (0 is Sunday) and minutes after midnight,
// both on Cairo's clock. Shown in the active language with Western digits (D69).

/** A date in January 2000 that falls on the weekday, for Intl to name it. */
const onWeekday = (day: number) => new Date(Date.UTC(2000, 0, 2 + day, 12));

export function weekdayName(lang: LanguageService, day: number, style: 'long' | 'short' = 'long') {
  return lang.formatDate(onWeekday(day), { weekday: style, timeZone: 'UTC' });
}

export function clockTime(lang: LanguageService, minute: number): string {
  return lang.formatDate(new Date(Date.UTC(2000, 0, 1, Math.floor(minute / 60), minute % 60)), {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

/** The week's days from Saturday, with their names in the active language. */
export function weekDays(lang: LanguageService): { day: number; name: string }[] {
  return WEEK_ORDER.map((day) => ({ day, name: weekdayName(lang, day) }));
}

/** "السبت 4:00 م – 5:30 م" for a slot. */
@Pipe({ name: 'lxSlot', pure: false })
export class SlotPipe implements PipeTransform {
  private readonly language = inject(LanguageService);

  transform(slot: { weekday: number; startMinute: number; durationMinutes: number }): string {
    return `${weekdayName(this.language, slot.weekday)} ${clockTime(this.language, slot.startMinute)} – ${clockTime(
      this.language,
      slot.startMinute + slot.durationMinutes,
    )}`;
  }
}

/** A price in piasters as a number of pounds, for `groups.egp`. */
@Pipe({ name: 'lxPounds', pure: false })
export class PoundsPipe implements PipeTransform {
  private readonly language = inject(LanguageService);

  transform(piasters: number | null | undefined): string {
    if (piasters == null) return '';
    return this.language.formatNumber(piasters / 100, { maximumFractionDigits: 2 });
  }
}
