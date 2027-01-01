import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AccessCodeItem, CodeBatchDetail, CodeExport } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxAccessPipe } from '../commerce/price-text';
import { CodePrintSheet, drawQr, type PrintSheet } from './code-print-sheet';
import { CodesApi } from './codes.api';

/** A day on Egypt's calendar shown as that day wherever the page runs. */
const DAY = { dateStyle: 'medium', timeZone: 'UTC' } as const;

/**
 * One batch of prepaid codes (M2.2a): its codes by their last four characters, who used each,
 * printing the codes as cut-out cards with a QR, a file of them, and disabling lost ones.
 * Printing and the file need `commerce.code.export`; disabling `commerce.code.generate`.
 */
@Component({
  selector: 'app-code-batch-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxAccessPipe,
    Alert,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    CodePrintSheet,
  ],
  providers: [LxAccessPipe],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink=".."
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="15" class="rtl:rotate-180" />{{
          'codes.back' | transloco
        }}
      </a>

      @if (error(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }

      @if (loading() && !batch()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(batchId())" />
        </section>
      } @else if (batch(); as b) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="flex min-w-0 flex-col gap-1">
              <h1 class="m-0 text-title font-semibold">
                <bdi>{{ b.label }}</bdi>
              </h1>
              <span class="flex flex-wrap items-center gap-2 text-caption text-muted">
                <span class="rounded-full bg-row px-2 py-0.5 text-tag font-medium">{{
                  'students.kind.' + b.target.kind | transloco
                }}</span>
                <bdi>{{ b.target.title }}</bdi>
              </span>
            </div>
            <div class="flex flex-wrap gap-2">
              @if (canExport) {
                <button
                  appButton
                  type="button"
                  variant="accent"
                  [loading]="printing()"
                  [disabled]="!b.available"
                  (click)="print(b)"
                >
                  <app-icon name="printer" [size]="17" />{{ 'codes.print.action' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="outline"
                  [loading]="downloading()"
                  (click)="download(b)"
                >
                  <app-icon name="download" [size]="17" />{{ 'codes.file' | transloco }}
                </button>
              }
            </div>
          </div>

          <dl class="m-0 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div class="flex flex-col gap-0.5 rounded-row bg-row p-3">
              <dt class="text-tag text-muted">{{ 'codes.form.access' | transloco }}</dt>
              <dd class="m-0 text-body">{{ b.access | lxAccess: 'CODE' }}</dd>
            </div>
            <div class="flex flex-col gap-0.5 rounded-row bg-row p-3">
              <dt class="text-tag text-muted">{{ 'codes.form.redeemBy' | transloco }}</dt>
              <dd class="num m-0 flex items-center gap-2 text-body">
                {{ b.redeemBy ? (b.redeemBy | lxDate: day) : ('codes.noLimit' | transloco) }}
                @if (b.expired) {
                  <span
                    class="rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                    >{{ 'codes.expired' | transloco }}</span
                  >
                }
              </dd>
            </div>
            <div class="flex flex-col gap-0.5 rounded-row bg-row p-3">
              <dt class="text-tag text-muted">{{ 'codes.usage' | transloco }}</dt>
              <dd class="num m-0 text-body">
                {{ 'codes.usedOf' | transloco: { used: b.redeemed, count: b.count } }}
              </dd>
            </div>
            <div class="flex flex-col gap-0.5 rounded-row bg-row p-3">
              <dt class="text-tag text-muted">{{ 'codes.made' | transloco }}</dt>
              <dd class="num m-0 text-body">
                {{ b.createdAt | lxDate }}
                @if (b.createdBy) {
                  · <bdi>{{ b.createdBy }}</bdi>
                }
              </dd>
            </div>
          </dl>

          @if (canGenerate && b.available) {
            @if (confirmingAll()) {
              <div
                class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft py-2 ps-3 pe-2"
              >
                <span class="flex-1 text-caption text-accent-text">{{
                  b.available | lxCount: 'codes.disableAllConfirm'
                }}</span>
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="busy()"
                  (click)="disableAll(b)"
                >
                  {{ 'codes.disableAll' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  (click)="confirmingAll.set(false)"
                >
                  {{ 'common.cancel' | transloco }}
                </button>
              </div>
            } @else {
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                class="self-start"
                (click)="confirmingAll.set(true)"
              >
                {{ 'codes.disableAll' | transloco }}
              </button>
            }
          }
        </section>

        <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">
            {{ b.count | lxCount: 'codes.codeCount' }}
          </h2>
          <p class="m-0 text-caption text-muted">{{ 'codes.hiddenHint' | transloco }}</p>
          <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
            @for (c of b.codes; track c.id; let i = $index) {
              <li class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-row bg-row px-3 py-2">
                <span class="num w-8 text-tag text-muted">{{ i + 1 }}</span>
                <span class="num text-body font-medium tracking-wider" dir="ltr"
                  >••••-••••-{{ c.tail }}</span
                >
                <span
                  class="rounded-full px-2.5 py-0.5 text-tag font-medium"
                  [class]="stateClass[c.state]"
                  >{{ 'codes.state.' + c.state | transloco }}</span
                >
                @if (c.redeemedBy) {
                  <span class="num min-w-0 flex-1 text-caption text-muted">
                    <bdi>{{ c.redeemedBy.fullName }}</bdi> · {{ c.redeemedAt | lxDate }}
                  </span>
                } @else {
                  <span class="flex-1"></span>
                }
                @if (canGenerate && c.state === 'AVAILABLE') {
                  @if (confirming() === c.id) {
                    <span class="flex items-center gap-1">
                      <button
                        appButton
                        type="button"
                        variant="accent"
                        size="sm"
                        [loading]="busy()"
                        (click)="disable(c)"
                      >
                        {{ 'codes.disableConfirm' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="confirming.set(null)"
                      >
                        {{ 'common.cancel' | transloco }}
                      </button>
                    </span>
                  } @else {
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="confirming.set(c.id)"
                    >
                      {{ 'codes.disable' | transloco }}
                    </button>
                  }
                }
              </li>
            }
          </ul>
        </section>
      }
    </div>
    @if (sheet(); as s) {
      <app-code-print-sheet [sheet]="s" />
    }
  `,
})
export class CodeBatchPage {
  private readonly api = inject(CodesApi);
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  private readonly accessText = inject(LxAccessPipe);
  private readonly workspace = inject(WorkspaceContext);

  readonly batchId = input.required<string>();

  protected readonly canExport = this.workspace.can('commerce.code.export');
  protected readonly canGenerate = this.workspace.can('commerce.code.generate');
  protected readonly batch = signal<CodeBatchDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly printing = signal(false);
  protected readonly downloading = signal(false);
  protected readonly confirming = signal<string | null>(null);
  protected readonly confirmingAll = signal(false);
  protected readonly sheet = signal<PrintSheet | null>(null);
  protected readonly day = DAY;
  protected readonly stateClass: Record<AccessCodeItem['state'], string> = {
    AVAILABLE: 'bg-card text-fg',
    REDEEMED: 'bg-positive-soft text-positive',
    DISABLED: 'bg-card text-muted line-through',
  };

  constructor() {
    effect(() => {
      const id = this.batchId();
      untracked(() => void this.load(id));
    });
  }

  protected async load(id: string): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.batch.set(await this.api.detail(id));
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  /** Prints the codes not used yet as cards, each with a QR to the page where they are used. */
  protected async print(b: CodeBatchDetail): Promise<void> {
    this.printing.set(true);
    this.error.set(null);
    try {
      const data = await this.api.export(b.id);
      const origin = this.document.location.origin;
      const usable = data.codes.filter((c) => c.state === 'AVAILABLE');
      const cards = await Promise.all(
        usable.map(async (c) => ({
          code: c.code,
          qr: await drawQr(`${origin}/redeem?code=${c.code}`),
        })),
      );
      this.sheet.set({
        teacher: this.workspace.access()?.workspace.name ?? '',
        title: b.target.title,
        access: this.accessText.transform(b.access, 'CODE'),
        redeemBy: b.redeemBy ? this.language.formatDate(b.redeemBy, DAY) : null,
        link: `${origin.replace(/^https?:\/\//, '')}/redeem`,
        cards,
      });
      // Let the sheet render and move into place, then print and clear it.
      await new Promise((r) => setTimeout(r, 150));
      const body = this.document.body;
      body.classList.add('lx-printing');
      const done = () => {
        body.classList.remove('lx-printing');
        this.sheet.set(null);
      };
      this.document.defaultView?.addEventListener('afterprint', done, { once: true });
      this.document.defaultView?.print();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.printing.set(false);
    }
  }

  /** A CSV of every code with its state, readable by Excel in Arabic (UTF-8 with a BOM). */
  protected async download(b: CodeBatchDetail): Promise<void> {
    this.downloading.set(true);
    this.error.set(null);
    try {
      const data: CodeExport = await this.api.export(b.id);
      const t = (key: string) => this.transloco.translate(key);
      const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
      const rows = [
        [t('codes.csv.code'), t('codes.csv.state'), t('codes.csv.target'), t('codes.csv.batch')],
        ...data.codes.map((c) => [c.code, t(`codes.state.${c.state}`), b.target.title, b.label]),
      ];
      const csv = '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = this.document.createElement('a');
      a.href = url;
      a.download = `${b.label.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'codes'}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.downloading.set(false);
    }
  }

  protected async disable(c: AccessCodeItem): Promise<void> {
    await this.act(() => this.api.disableCode(c.id, c.version));
  }

  protected async disableAll(b: CodeBatchDetail): Promise<void> {
    await this.act(async () => {
      await this.api.disableBatch(b.id, b.version);
    });
  }

  /** Runs a change, then shows the batch as it is now (also after someone else's change). */
  private async act(change: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await change();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
      this.confirming.set(null);
      this.confirmingAll.set(false);
    }
    await this.load(this.batchId());
  }
}
