import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { BranchDoor, DoorResult } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AttendanceApi } from './attendance.api';
import { QrScanner } from './qr-scanner';
import { PoundsPipe } from './schedule-format';

/** What the door last answered. */
type DoorNote = { kind: 'in'; result: DoorResult } | { kind: 'error'; key: string; name?: string };

/** The sessions on the screen are read again this often, as some begin and others end. */
const REFRESH_MS = 60_000;
/** Whether the camera was on, kept for the next time the door opens on this device. */
const CAMERA_KEY = 'lx.door.camera';

/**
 * A branch's door (M5.6b): a screen by the entrance where the desk scans cards or types numbers.
 * Each student goes to their session at the branch now, on time or late, with a colour and a
 * short sound so the desk need not look. For those who mark attendance and see every group.
 */
@Component({
  selector: 'app-door-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PoundsPipe,
    Autofocus,
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Button,
    Icon,
    ErrorState,
    SkeletonRows,
    QrScanner,
  ],
  template: `
    <div class="flex flex-col gap-5" #screen data-door>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <a
          routerLink=".."
          class="flex items-center gap-1.5 text-caption text-muted no-underline hover:text-fg"
        >
          <app-icon name="arrow-back" [size]="15" class="rtl:-scale-x-100" />{{
            'door.back' | transloco
          }}
        </a>
        <div class="flex flex-wrap gap-2">
          <button
            appButton
            type="button"
            size="sm"
            [variant]="camera() ? 'accent' : 'outline'"
            [attr.aria-pressed]="camera()"
            (click)="toggleCamera()"
            data-camera
          >
            <app-icon name="camera" [size]="15" />{{
              (camera() ? 'scanner.stop' : 'scanner.start') | transloco
            }}
          </button>
          <button appButton type="button" size="sm" variant="ghost" (click)="fullScreen()">
            <app-icon name="expand" [size]="15" />{{ 'door.fullScreen' | transloco }}
          </button>
        </div>
      </div>

      @if (failed(); as f) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="f" (retry)="load()" />
        </section>
      } @else if (door(); as d) {
        <h1 class="m-0 text-title font-semibold">
          {{ 'door.title' | transloco: { branch: d.branch.name } }}
        </h1>

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div class="flex flex-col gap-4">
            <section
              class="flex min-h-40 flex-col items-center justify-center gap-2 rounded-card p-6 text-center shadow-card transition-colors"
              [class]="tone()"
              aria-live="assertive"
              data-door-result
              [attr.data-outcome]="outcome()"
            >
              @if (note(); as n) {
                @if (n.kind === 'in') {
                  <span
                    class="text-heading font-semibold"
                    [class.text-positive]="n.result.already || n.result.status === 'PRESENT'"
                    [class.text-star]="!n.result.already && n.result.status === 'LATE'"
                    >{{
                      (n.result.already ? 'door.already' : 'roll.status.' + n.result.status)
                        | transloco
                    }}</span
                  >
                  <strong class="text-kpi font-semibold"
                    ><bdi>{{ n.result.student.name }}</bdi></strong
                  >
                  <span class="num text-body">
                    {{ n.result.student.number }} ·
                    <bdi>{{ n.result.session.group.name }}</bdi>
                    @if (n.result.session.room) {
                      · <bdi>{{ n.result.session.room.name }}</bdi>
                    }
                  </span>
                  @if (n.result.owedPiasters) {
                    <span
                      class="num mt-1 rounded-full bg-accent-soft px-3 py-1 text-body font-semibold text-accent-text"
                      data-door-owed
                      >{{
                        'pay.owes' | transloco: { amount: (n.result.owedPiasters | lxPounds) }
                      }}</span
                    >
                  }
                } @else {
                  <span class="text-heading font-semibold">{{
                    n.key | transloco: { name: n.name ?? '' }
                  }}</span>
                }
              } @else {
                <span class="text-heading font-semibold text-muted">{{
                  'door.waiting' | transloco
                }}</span>
              }
            </section>

            <form class="flex gap-2" (submit)="$event.preventDefault(); checkIn()">
              <input
                #codeInput
                appAutofocus
                class="lx-input num h-14 min-w-0 flex-1 text-heading"
                dir="ltr"
                inputmode="numeric"
                autocomplete="off"
                maxlength="20"
                [attr.aria-label]="'roll.codeLabel' | transloco"
                [placeholder]="'roll.codePlaceholder' | transloco"
                [value]="code()"
                (input)="code.set($any($event.target).value)"
                data-door-code
              />
              <button
                appButton
                type="submit"
                variant="accent"
                class="h-14"
                [loading]="checking()"
                [disabled]="!code().trim()"
                data-door-send
              >
                <app-icon name="check" [size]="18" />{{ 'roll.checkIn' | transloco }}
              </button>
            </form>
            <p class="m-0 text-caption text-muted">{{ 'door.hint' | transloco }}</p>

            @if (camera()) {
              <app-qr-scanner (scanned)="scan($event)" />
            }
          </div>

          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'door.now' | transloco }}</h2>
            @if (d.sessions.length) {
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (s of d.sessions; track s.id) {
                  <li
                    class="flex items-center justify-between gap-3 rounded-row bg-row px-3.5 py-2.5"
                    data-door-session
                  >
                    <div class="flex min-w-0 flex-col gap-0.5">
                      <strong class="truncate font-medium"
                        ><bdi>{{ s.group.name }}</bdi></strong
                      >
                      <span class="num text-caption text-muted">
                        {{ s.startsAt | lxDate: time }} – {{ s.endsAt | lxDate: time }}
                        @if (s.room) {
                          · <bdi>{{ s.room.name }}</bdi>
                        }
                      </span>
                    </div>
                    <span class="num font-semibold" [attr.data-came]="s.id">{{
                      'door.came' | transloco: { came: s.came, expected: s.expected }
                    }}</span>
                  </li>
                }
              </ul>
            } @else {
              <p class="m-0 rounded-row bg-row px-3.5 py-3 text-caption text-muted">
                {{ 'door.none' | transloco }}
              </p>
            }
          </section>
        </div>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class DoorPage {
  private readonly api = inject(AttendanceApi);
  private readonly document = inject(DOCUMENT);

  readonly branchId = input.required<string>();

  protected readonly time = CAIRO_TIME;
  protected readonly door = signal<BranchDoor | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly code = signal('');
  protected readonly checking = signal(false);
  protected readonly note = signal<DoorNote | null>(null);
  protected readonly camera = signal(this.cameraWasOn());
  private readonly codeInput = viewChild<ElementRef<HTMLInputElement>>('codeInput');
  private readonly screen = viewChild<ElementRef<HTMLElement>>('screen');
  private audio: AudioContext | null = null;

  constructor() {
    queueMicrotask(() => void this.load());
    const timer = setInterval(() => void this.load(true), REFRESH_MS);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      void this.audio?.close();
    });
  }

  protected outcome(): string {
    const n = this.note();
    if (!n) return 'none';
    return n.kind === 'error' ? 'error' : n.result.already ? 'already' : n.result.status;
  }

  protected tone(): string {
    switch (this.outcome()) {
      case 'PRESENT':
      case 'already':
        return 'bg-positive-soft text-fg';
      case 'LATE':
        return 'bg-star/15 text-fg';
      case 'error':
        return 'bg-accent-soft text-accent-text';
      default:
        return 'bg-card';
    }
  }

  protected async load(quiet = false): Promise<void> {
    if (!quiet) this.failed.set(null);
    try {
      this.door.set(await this.api.door(this.branchId()));
    } catch (e) {
      if (!quiet) {
        const error = toApiError(e);
        this.failed.set(
          error.status === 404
            ? 'errors.BRANCH_NOT_FOUND'
            : error.status === 403
              ? 'door.notAllowed'
              : 'state.errorBody',
        );
      }
    }
  }

  protected scan(code: string): void {
    this.code.set(code);
    void this.checkIn();
  }

  protected async checkIn(): Promise<void> {
    const code = this.code().trim();
    if (!code || this.checking()) return;
    this.checking.set(true);
    try {
      const result = await this.api.doorCheckIn(this.branchId(), code);
      this.note.set({ kind: 'in', result });
      this.door.update((d) =>
        d
          ? {
              ...d,
              sessions: d.sessions.map((s) => (s.id === result.session.id ? result.session : s)),
            }
          : d,
      );
      this.beep(result.already || result.status === 'PRESENT' ? 'ok' : 'late');
      this.code.set('');
    } catch (e) {
      const error = toApiError(e);
      const name = typeof error.details['name'] === 'string' ? error.details['name'] : undefined;
      this.note.set({
        kind: 'error',
        key: error.code === 'STUDENT_NOT_FOUND' ? 'roll.unknown' : error.messageKey,
        name,
      });
      this.beep('error');
      this.code.set('');
    } finally {
      this.checking.set(false);
      queueMicrotask(() => this.focus());
    }
  }

  protected toggleCamera(): void {
    const on = !this.camera();
    this.camera.set(on);
    try {
      localStorage.setItem(CAMERA_KEY, on ? '1' : '0');
    } catch {
      // Private browsing: the choice is not kept, nothing else changes.
    }
    this.focus();
  }

  protected fullScreen(): void {
    void this.screen()
      ?.nativeElement.requestFullscreen?.()
      .catch(() => undefined);
    this.focus();
  }

  private focus(): void {
    this.codeInput()?.nativeElement.focus();
  }

  private cameraWasOn(): boolean {
    try {
      return localStorage.getItem(CAMERA_KEY) === '1';
    } catch {
      return false;
    }
  }

  /** A short sound, so the desk knows without looking: one high, two for late, one low. */
  private beep(kind: 'ok' | 'late' | 'error'): void {
    try {
      const view = this.document.defaultView;
      if (!view?.AudioContext) return;
      this.audio ??= new view.AudioContext();
      const ctx = this.audio;
      const tones = kind === 'ok' ? [880] : kind === 'late' ? [660, 660] : [220];
      tones.forEach((hz, i) => {
        const at = ctx.currentTime + i * 0.18;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = hz;
        gain.gain.setValueAtTime(0.15, at);
        gain.gain.exponentialRampToValueAtTime(0.001, at + (kind === 'error' ? 0.35 : 0.14));
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.4);
      });
    } catch {
      // No sound on this device: the colour still says it.
    }
  }
}
