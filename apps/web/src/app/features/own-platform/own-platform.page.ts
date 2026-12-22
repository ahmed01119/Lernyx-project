import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnDestroy,
  signal,
} from '@angular/core';
import {
  type AddressCheck,
  LOGO_MIN_PX,
  type OwnPlatform,
  PHOTO_SOURCE_MAX_BYTES,
  PHOTO_TYPES,
  PLATFORM_COLOR_KEYS,
  PLATFORM_COLORS,
  PLATFORM_NAME_MAX,
  type PlatformColor,
  platformAddressSchema,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { PhotoCropper } from '../public-page/photo-cropper';
import { OwnPlatformApi } from './own-platform.api';
import { PlatformPreview } from './platform-preview';

/**
 * "My own platform" (M2.5a, D84): the owner picks a name, an address, a logo and a colour, sees
 * how it will look, and sends the request. Once live, the colour and the logo change at once and
 * a new name or address waits for the Super Admin.
 */
@Component({
  selector: 'app-own-platform-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxDatePipe,
    Alert,
    Button,
    FormField,
    Icon,
    ErrorState,
    SkeletonRows,
    PhotoCropper,
    PlatformPreview,
  ],
  template: `
    <div class="mx-auto flex max-w-[1100px] flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'ownPlatform.title' | transloco }}</h1>
        <p class="m-0 text-body text-muted">{{ 'ownPlatform.subtitle' | transloco }}</p>
      </div>

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (platform(); as p) {
        <!-- Where things stand. -->
        @switch (p.state) {
          @case ('LIVE') {
            <app-alert tone="success">
              {{ 'ownPlatform.state.LIVE' | transloco }}
              <a
                [href]="siteUrl(p.live!.host)"
                target="_blank"
                rel="noopener"
                dir="ltr"
                class="font-semibold text-inherit underline underline-offset-2"
                >{{ p.live!.host }}</a
              >
            </app-alert>
          }
          @case ('PENDING') {
            <app-alert tone="info">{{ 'ownPlatform.state.PENDING' | transloco }}</app-alert>
          }
          @case ('REJECTED') {
            <app-alert>
              {{ 'ownPlatform.state.REJECTED' | transloco }}
              <bdi>{{ p.request?.reason }}</bdi>
            </app-alert>
          }
          @case ('SUSPENDED') {
            <app-alert>
              {{ 'ownPlatform.state.SUSPENDED' | transloco }}
              <bdi>{{ p.suspendedReason }}</bdi>
            </app-alert>
          }
        }
        @if (p.live && p.request; as r) {
          <app-alert [tone]="r.state === 'PENDING' ? 'info' : 'error'">
            {{ 'ownPlatform.change.' + r.state | transloco }}
            <bdi class="font-semibold">{{ r.name }}</bdi> ·
            <bdi dir="ltr" class="font-semibold">{{ r.address }}.{{ p.domain }}</bdi>
            @if (r.reason) {
              — <bdi>{{ r.reason }}</bdi>
            }
          </app-alert>
        }
        @if (!p.allowed) {
          <section class="flex flex-col items-start gap-2 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 flex items-center gap-2 text-heading font-semibold">
              <app-icon name="lock" [size]="16" />{{ 'ownPlatform.notAllowed.title' | transloco }}
            </h2>
            <p class="m-0 text-body text-muted">{{ 'ownPlatform.notAllowed.body' | transloco }}</p>
          </section>
        }

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <section class="flex flex-col gap-5 rounded-card bg-card p-5 shadow-card">
            <!-- Logo: saved on its own, shown at once. -->
            <div class="flex flex-col gap-3">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'ownPlatform.logo.title' | transloco }}
              </h2>
              @if (picked(); as file) {
                <app-photo-cropper
                  shape="logo"
                  frameLabel="ownPlatform.logo.frame"
                  [file]="file"
                  [busy]="logoBusy()"
                  (cropped)="uploadLogo($event)"
                  (cancelled)="picked.set(null)"
                  (unreadable)="logoProblem('publicPage.photo.unreadable')"
                />
              } @else {
                <div class="flex flex-wrap items-center gap-4">
                  <span
                    class="flex size-20 flex-none items-center justify-center overflow-hidden rounded-[18px] bg-row text-muted ring-1 ring-line"
                  >
                    @if (p.logoUrl) {
                      <img [src]="p.logoUrl" alt="" class="size-full object-cover" />
                    } @else {
                      <app-icon name="upload" [size]="22" />
                    }
                  </span>
                  <div class="flex flex-col gap-2">
                    <input
                      #logoInput
                      type="file"
                      hidden
                      [accept]="photoTypes"
                      (change)="pick(logoInput)"
                    />
                    <button
                      appButton
                      type="button"
                      variant="outline"
                      size="sm"
                      class="self-start"
                      [disabled]="locked()"
                      (click)="logoInput.click()"
                    >
                      <app-icon name="upload" [size]="15" />{{
                        (p.logoUrl ? 'ownPlatform.logo.change' : 'ownPlatform.logo.pick')
                          | transloco
                      }}
                    </button>
                    <span class="text-caption text-muted">{{
                      'ownPlatform.logo.hint' | transloco: { min: logoMin }
                    }}</span>
                  </div>
                </div>
              }
              @if (logoError(); as key) {
                <app-alert>{{ key | transloco }}</app-alert>
              }
            </div>

            <form
              class="flex flex-col gap-4 border-t border-line pt-5"
              novalidate
              (submit)="$event.preventDefault(); send()"
            >
              <app-field
                for="platform-name"
                [label]="'ownPlatform.name' | transloco"
                [hint]="'ownPlatform.nameHint' | transloco"
                [error]="nameError()"
              >
                <input
                  #nameBox
                  id="platform-name"
                  class="lx-input"
                  [maxLength]="nameMax"
                  [value]="name()"
                  [disabled]="locked()"
                  (input)="name.set(nameBox.value)"
                />
              </app-field>

              <app-field
                for="platform-address"
                [label]="'ownPlatform.address' | transloco"
                [hint]="addressHint() | transloco"
                [error]="addressError()"
              >
                <div class="flex items-stretch overflow-hidden rounded-[12px]" dir="ltr">
                  <input
                    #addressBox
                    id="platform-address"
                    class="lx-input min-w-0 flex-1 rounded-e-none"
                    autocapitalize="off"
                    spellcheck="false"
                    [value]="address()"
                    [disabled]="locked()"
                    (input)="typed(addressBox.value)"
                  />
                  <span
                    class="flex items-center bg-row px-3 text-caption whitespace-nowrap text-muted"
                    >.{{ p.domain }}</span
                  >
                </div>
              </app-field>

              <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
                <legend class="mb-2 p-0 text-caption font-medium">
                  {{ 'ownPlatform.color' | transloco }}
                </legend>
                <div class="flex flex-wrap gap-2.5">
                  @for (c of colors; track c) {
                    <label
                      class="relative flex size-10 cursor-pointer items-center justify-center rounded-full ring-offset-2 ring-offset-card has-[:checked]:ring-2 has-[:checked]:ring-fg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
                      [style.background]="swatch(c)"
                    >
                      <input
                        type="radio"
                        name="platform-color"
                        class="sr-only"
                        [checked]="color() === c"
                        [disabled]="locked()"
                        [attr.aria-label]="'ownPlatform.colors.' + c | transloco"
                        (change)="color.set(c)"
                      />
                      @if (color() === c) {
                        <app-icon name="check" [size]="16" class="text-white" />
                      }
                    </label>
                  }
                </div>
                <span class="text-tag text-muted">{{ 'ownPlatform.colorHint' | transloco }}</span>
              </fieldset>

              @if (saveError(); as e) {
                <app-alert>{{ e | transloco }}</app-alert>
              }
              @if (savedKey(); as k) {
                <app-alert tone="success">{{ k | transloco }}</app-alert>
              }
              <div class="flex flex-wrap items-center gap-3">
                <button
                  appButton
                  type="submit"
                  variant="accent"
                  [loading]="saving()"
                  [disabled]="locked() || !changed()"
                >
                  {{ submitKey() | transloco }}
                </button>
                @if (needsReview()) {
                  <span class="text-caption text-muted">{{
                    'ownPlatform.reviewNote' | transloco
                  }}</span>
                }
              </div>
              @if (p.request; as r) {
                <p class="num m-0 text-tag text-muted">
                  {{ 'ownPlatform.sentOn' | transloco }} {{ r.at | lxDate: day }}
                </p>
              }
            </form>
          </section>

          <section
            class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card lg:sticky lg:top-5"
          >
            <h2 class="m-0 text-heading font-semibold">
              {{ 'ownPlatform.preview.title' | transloco }}
            </h2>
            <app-platform-preview
              [name]="name()"
              [color]="color()"
              [logoUrl]="p.logoUrl"
              [host]="address() ? address() + '.' + p.domain : null"
            />
          </section>
        </div>
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="6" />
        </section>
      }
    </div>
  `,
})
export class OwnPlatformPage implements OnDestroy {
  private readonly api = inject(OwnPlatformApi);

  protected readonly colors = PLATFORM_COLOR_KEYS;
  protected readonly photoTypes = PHOTO_TYPES.join(',');
  protected readonly nameMax = PLATFORM_NAME_MAX;
  protected readonly logoMin = LOGO_MIN_PX;
  protected readonly day = { dateStyle: 'medium' } as const;

  protected readonly platform = signal<OwnPlatform | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly name = signal('');
  protected readonly address = signal('');
  protected readonly color = signal<PlatformColor>('red');
  protected readonly check = signal<AddressCheck | null>(null);
  protected readonly picked = signal<File | null>(null);
  protected readonly logoBusy = signal(false);
  protected readonly logoError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);
  protected readonly savedKey = signal<string | null>(null);
  protected readonly tried = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** The form cannot be used: not in the plan, or stopped by the Super Admin. */
  protected readonly locked = computed(() => {
    const p = this.platform();
    return !p?.allowed || p.state === 'SUSPENDED';
  });

  /** What the form is compared with: the waiting request, else what is live. */
  private readonly base = computed(() => {
    const p = this.platform();
    const shown = p?.request ?? p?.live;
    return { name: shown?.name ?? '', address: shown?.address ?? '', color: p?.color ?? 'red' };
  });

  protected readonly changed = computed(() => {
    const b = this.base();
    const p = this.platform();
    // A refused request may be sent again as it is.
    if (p?.state === 'REJECTED' || p?.request?.state === 'REJECTED') return true;
    if (p?.state === 'NONE') return true;
    return (
      b.name !== this.name().trim() || b.address !== this.address() || b.color !== this.color()
    );
  });

  /** The name or the address differs from what is live: the Super Admin has to see it. */
  protected readonly needsReview = computed(() => {
    const live = this.platform()?.live;
    return !live || live.name !== this.name().trim() || live.address !== this.address();
  });

  protected readonly submitKey = computed(() => {
    if (!this.platform()?.live) return 'ownPlatform.send';
    return this.needsReview() ? 'ownPlatform.sendChange' : 'common.save';
  });

  protected readonly nameError = computed(() => {
    if (!this.tried()) return null;
    const n = this.name().trim().length;
    return n < 2 ? 'TOO_SHORT' : null;
  });

  protected readonly addressError = computed(() => {
    const value = this.address();
    if (!value) return this.tried() ? 'REQUIRED' : null;
    const parsed = platformAddressSchema.safeParse(value);
    if (!parsed.success) return parsed.error.issues[0].message;
    const c = this.check();
    return c && c.address === value && !c.available ? 'PLATFORM_TAKEN' : null;
  });

  protected readonly addressHint = computed(() => {
    const c = this.check();
    return c && c.address === this.address() && c.available
      ? 'ownPlatform.addressFree'
      : 'ownPlatform.addressHint';
  });

  constructor() {
    void this.load();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.fill(await this.api.get());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  private fill(p: OwnPlatform): void {
    this.platform.set(p);
    const shown = p.request ?? p.live;
    this.name.set(shown?.name ?? p.suggested.name);
    this.address.set(shown?.address ?? p.suggested.address.slice(0, 30));
    this.color.set(p.color);
    this.check.set(null);
    if (p.allowed && p.state === 'NONE') void this.ask(this.address());
  }

  protected swatch(c: PlatformColor): string {
    return PLATFORM_COLORS[c].light;
  }

  protected typed(value: string): void {
    const address = value.trim().toLowerCase();
    this.address.set(address);
    this.savedKey.set(null);
    clearTimeout(this.timer);
    if (platformAddressSchema.safeParse(address).success) {
      this.timer = setTimeout(() => void this.ask(address), 400);
    }
  }

  private async ask(address: string): Promise<void> {
    const p = this.platform();
    // Its own live or asked-for address is always fine.
    if (!address || address === p?.live?.address || address === p?.request?.address) return;
    try {
      const answer = await this.api.check(address);
      if (answer.address === this.address()) this.check.set(answer);
    } catch {
      // Checked again on sending.
    }
  }

  protected pick(field: HTMLInputElement): void {
    const file = field.files?.[0];
    field.value = '';
    this.logoError.set(null);
    if (!file) return;
    if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
      this.logoProblem('publicPage.photo.wrongType');
    } else if (file.size > PHOTO_SOURCE_MAX_BYTES) {
      this.logoProblem('publicPage.photo.tooBig');
    } else {
      this.picked.set(file);
    }
  }

  protected logoProblem(key: string): void {
    this.picked.set(null);
    this.logoError.set(key);
  }

  protected async uploadLogo(blob: Blob): Promise<void> {
    if (this.logoBusy()) return;
    this.logoBusy.set(true);
    this.logoError.set(null);
    try {
      const p = await this.api.setLogo(blob);
      // Only the logo and the version change; what is typed stays.
      this.platform.set(p);
      this.picked.set(null);
      this.saveError.set(null);
    } catch (e) {
      this.logoError.set(toApiError(e).messageKey);
    } finally {
      this.logoBusy.set(false);
    }
  }

  protected async send(): Promise<void> {
    this.tried.set(true);
    this.saveError.set(null);
    this.savedKey.set(null);
    const p = this.platform();
    if (!p || this.saving() || this.nameError() || this.addressError()) return;
    if (!p.logoUrl) {
      this.saveError.set('errors.PLATFORM_LOGO_NEEDED');
      return;
    }
    const review = this.needsReview();
    this.saving.set(true);
    try {
      const saved = await this.api.save({
        version: p.version,
        name: this.name().trim(),
        address: this.address(),
        color: this.color(),
      });
      this.fill(saved);
      this.tried.set(false);
      this.savedKey.set(review ? 'ownPlatform.sent' : 'ownPlatform.savedColor');
    } catch (e) {
      const error = toApiError(e);
      this.saveError.set(error.messageKey);
      if (error.code === 'VERSION_CONFLICT') void this.load();
    } finally {
      this.saving.set(false);
    }
  }

  /** A platform's address, opened in a new tab. */
  protected siteUrl(host: string): string {
    return `${location.protocol}//${host}`;
  }
}
