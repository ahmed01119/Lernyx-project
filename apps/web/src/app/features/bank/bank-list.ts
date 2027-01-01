import { signal } from '@angular/core';
import type { BankPage } from '@edu/shared';
import { toApiError } from '../../core/api/api-error';
import type { BankApi, BankFilter } from './bank.api';

/** The bank's list as the page and the exam's picker keep it: a filter, a page and its state. */
export class BankList {
  readonly filter;
  readonly number = signal(1);
  readonly page = signal<BankPage | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  /** Only the newest answer counts: the filter may change while one is on its way. */
  private latest = 0;

  constructor(
    private readonly api: BankApi,
    initial: BankFilter,
  ) {
    this.filter = signal(initial);
  }

  pages(): number {
    const p = this.page();
    return p ? Math.max(1, Math.ceil(p.total / p.pageSize)) : 1;
  }

  /** Whether anything narrows the list, to tell an empty bank from an empty search. */
  filtered(): boolean {
    return Object.values(this.filter()).some((v) => v);
  }

  change(filter: BankFilter): void {
    this.filter.set(filter);
    this.number.set(1);
    void this.load();
  }

  go(page: number): void {
    this.number.set(page);
    void this.load();
  }

  async load(): Promise<void> {
    const turn = ++this.latest;
    this.loading.set(true);
    this.error.set(null);
    try {
      const page = await this.api.list(this.filter(), this.number());
      if (turn !== this.latest) return;
      this.page.set(page);
      // The last question of the last page went away.
      if (!page.items.length && page.total && this.number() > 1) this.go(this.pages());
    } catch (e) {
      if (turn === this.latest) this.error.set(toApiError(e).messageKey);
    } finally {
      if (turn === this.latest) this.loading.set(false);
    }
  }
}
