import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import {
  BIO_MAX,
  HEADLINE_MAX,
  normalizeEgyptianMobile,
  normalizeSocialLink,
  PHOTO_SOURCE_MAX_BYTES,
  PHOTO_TYPES,
  type PublicPageSettings,
  SOCIAL_NETWORKS,
  type SocialNetwork,
} from '@edu/shared';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { ApiError, toApiError } from '../../core/api/api-error';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { FormState } from '../auth/form-helpers';
import { PhotoCropper } from './photo-cropper';
import { PublicPageApi } from './public-page.api';
import { TeachersOnPage } from './teachers-on-page';

const maxLength =
  (n: number): ValidatorFn =>
  (c) =>
    String(c.value ?? '').trim().length <= n ? null : { code: 'TOO_LONG' };
const phone: ValidatorFn = (c) =>
  !String(c.value ?? '').trim() || normalizeEgyptianMobile(String(c.value))
    ? null
    : { code: 'INVALID_PHONE' };
const link =
  (network: SocialNetwork): ValidatorFn =>
  (c) =>
    !String(c.value ?? '').trim() || normalizeSocialLink(network, String(c.value))
      ? null
      : { code: 'INVALID_LINK' };

/** How each network's address usually looks, as a placeholder. */
const EXAMPLES: Record<SocialNetwork, string> = {
  facebook: 'facebook.com/…',
  youtube: 'youtube.com/@…',
  tiktok: 'tiktok.com/@…',
  telegram: 't.me/…',
};

/**
 * "My public page" (M1.4a): the photo, a one-line headline, a short bio and the ways students
 * reach the teacher, with a preview of how the page's top will look. The photo is saved on its
 * own; the text with the Save button.
 */
@Component({
  selector: 'app-public-page-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    TranslocoPipe,
    Alert,
    Button,
    FormField,
    Icon,
    ErrorState,
    SkeletonRows,
    PhotoCropper,
    RouterLink,
    TeachersOnPage,
  ],
  template: `
    <div class="mx-auto flex max-w-[1100px] flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'publicPage.title' | transloco }}</h1>
        <p class="m-0 text-body text-muted">{{ 'publicPage.subtitle' | transloco }}</p>
      </div>
      @if (canOwnPlatform) {
        <a
          routerLink="platform"
          class="group flex items-center gap-4 rounded-card bg-card p-5 text-fg no-underline shadow-card"
        >
          <span
            class="flex size-11 flex-none items-center justify-center rounded-full bg-accent-soft text-accent-text"
            ><app-icon name="globe" [size]="20"
          /></span>
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="text-heading font-semibold">{{
              'ownPlatform.card.title' | transloco
            }}</span>
            <span class="text-caption text-muted">{{ 'ownPlatform.card.body' | transloco }}</span>
          </span>
          <app-icon
            name="arrow-back"
            [size]="18"
            class="text-muted transition-transform group-hover:-translate-x-1 ltr:-scale-x-100 ltr:group-hover:translate-x-1"
          />
        </a>
      }

      @if (loading()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (page(); as p) {
        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <!-- Settings -->
          <section class="flex flex-col gap-5 rounded-card bg-card p-5 shadow-card">
            <div class="flex flex-col gap-3">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'publicPage.photo.title' | transloco }}
              </h2>
              @if (picked(); as file) {
                <app-photo-cropper
                  [file]="file"
                  [busy]="photoBusy()"
                  (cropped)="uploadPhoto($event)"
                  (cancelled)="picked.set(null)"
                  (unreadable)="photoProblem('publicPage.photo.unreadable')"
                />
              } @else {
                <div class="flex flex-wrap items-center gap-4">
                  <span
                    class="flex size-20 flex-none items-center justify-center overflow-hidden rounded-full bg-row text-title font-semibold text-muted ring-1 ring-line"
                  >
                    @if (p.photoUrl) {
                      <img [src]="p.photoUrl" alt="" class="size-full object-cover" />
                    } @else {
                      {{ initial() }}
                    }
                  </span>
                  <div class="flex flex-col gap-2">
                    <div class="flex flex-wrap gap-2">
                      <input
                        #photoInput
                        type="file"
                        hidden
                        [accept]="photoTypes"
                        (change)="pick(photoInput)"
                      />
                      <button
                        appButton
                        type="button"
                        variant="outline"
                        size="sm"
                        (click)="photoInput.click()"
                      >
                        <app-icon name="upload" [size]="15" />{{
                          (p.photoUrl ? 'publicPage.photo.change' : 'publicPage.photo.pick')
                            | transloco
                        }}
                      </button>
                      @if (p.photoUrl) {
                        <button
                          appButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          [loading]="photoBusy()"
                          (click)="removePhoto()"
                        >
                          {{ 'publicPage.photo.remove' | transloco }}
                        </button>
                      }
                    </div>
                    <span class="text-caption text-muted">{{
                      'publicPage.photo.hint' | transloco
                    }}</span>
                  </div>
                </div>
              }
              @if (photoError(); as key) {
                <app-alert>{{ key | transloco }}</app-alert>
              }
            </div>

            <form
              [formGroup]="form"
              (ngSubmit)="save()"
              class="flex flex-col gap-4 border-t border-line pt-5"
              [class.lx-shake]="state.shake()"
              novalidate
            >
              @if (state.error(); as error) {
                <app-alert>{{ error.messageKey | transloco }}</app-alert>
              }
              <h2 class="m-0 text-heading font-semibold">{{ 'publicPage.about' | transloco }}</h2>
              <app-field
                for="page-headline"
                [label]="'publicPage.headline' | transloco"
                [optional]="true"
                [hint]="
                  ('publicPage.headlineHint' | transloco) +
                  ' · ' +
                  ('publicPage.count' | transloco: { n: count('headline'), max: headlineMax })
                "
                [error]="state.field('headline')"
              >
                <input
                  class="lx-input"
                  id="page-headline"
                  formControlName="headline"
                  [attr.maxlength]="headlineMax"
                  [placeholder]="'publicPage.headlinePlaceholder' | transloco"
                  [attr.aria-invalid]="!!state.field('headline')"
                />
              </app-field>
              <app-field
                for="page-bio"
                [label]="'publicPage.bio' | transloco"
                [optional]="true"
                [hint]="'publicPage.count' | transloco: { n: count('bio'), max: bioMax }"
                [error]="state.field('bio')"
              >
                <textarea
                  class="lx-input"
                  id="page-bio"
                  formControlName="bio"
                  rows="5"
                  [attr.maxlength]="bioMax"
                  [placeholder]="'publicPage.bioPlaceholder' | transloco"
                  [attr.aria-invalid]="!!state.field('bio')"
                ></textarea>
              </app-field>

              <div class="flex flex-col gap-1 border-t border-line pt-5">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'publicPage.contact' | transloco }}
                </h2>
                <p class="m-0 text-caption text-muted">
                  {{ 'publicPage.contactHint' | transloco }}
                </p>
              </div>
              <app-field
                for="page-whatsapp"
                [label]="'publicPage.whatsapp' | transloco"
                [optional]="true"
                [hint]="'publicPage.whatsappHint' | transloco"
                [error]="state.field('whatsapp')"
              >
                <input
                  class="lx-input num max-w-xs"
                  id="page-whatsapp"
                  type="tel"
                  dir="ltr"
                  inputmode="tel"
                  autocomplete="tel"
                  formControlName="whatsapp"
                  placeholder="01xxxxxxxxx"
                  [attr.aria-invalid]="!!state.field('whatsapp')"
                />
              </app-field>
              <div class="grid gap-4 sm:grid-cols-2">
                @for (n of networks; track n) {
                  <app-field
                    [for]="'page-' + n"
                    [label]="'publicPage.networks.' + n | transloco"
                    [optional]="true"
                    [error]="state.field(n)"
                  >
                    <input
                      class="lx-input"
                      [id]="'page-' + n"
                      type="url"
                      dir="ltr"
                      inputmode="url"
                      [formControlName]="n"
                      [placeholder]="examples[n]"
                      [attr.aria-invalid]="!!state.field(n)"
                    />
                  </app-field>
                }
              </div>
              <div class="flex items-start gap-2.5 text-caption">
                <input
                  id="page-in-directory"
                  type="checkbox"
                  class="lx-checkbox mt-px"
                  formControlName="inDirectory"
                  data-page-in-directory
                />
                <label for="page-in-directory" class="flex cursor-pointer flex-col gap-0.5">
                  <span class="font-medium">{{ 'publicPage.inDirectory' | transloco }}</span>
                  <span class="text-muted">{{ 'publicPage.inDirectoryHint' | transloco }}</span>
                </label>
              </div>
              @if (isCenter()) {
                <div class="flex items-start gap-2.5 text-caption">
                  <input
                    id="page-accepts-bookings"
                    type="checkbox"
                    class="lx-checkbox mt-px"
                    formControlName="acceptsBookings"
                    data-page-accepts-bookings
                  />
                  <label for="page-accepts-bookings" class="flex cursor-pointer flex-col gap-0.5">
                    <span class="font-medium">{{ 'publicPage.acceptsBookings' | transloco }}</span>
                    <span class="text-muted">{{
                      'publicPage.acceptsBookingsHint' | transloco
                    }}</span>
                  </label>
                </div>
              }
              <div class="flex flex-wrap items-center gap-3">
                <button
                  appButton
                  type="submit"
                  variant="accent"
                  [loading]="state.busy()"
                  [done]="saved()"
                >
                  {{ 'common.save' | transloco }}
                </button>
              </div>
            </form>
          </section>

          @if (isCenter()) {
            <app-teachers-on-page class="lg:col-start-1" />
          }

          <!-- Preview: the top of the public page, from what is typed now. -->
          <aside class="flex flex-col gap-3 lg:sticky lg:top-6">
            <span class="text-caption font-medium text-muted">{{
              'publicPage.preview' | transloco
            }}</span>
            <div
              class="flex flex-col items-center gap-3 rounded-card bg-card p-6 text-center shadow-card"
            >
              <span
                class="flex size-24 items-center justify-center overflow-hidden rounded-full bg-row text-title font-semibold text-muted ring-1 ring-line"
              >
                @if (p.photoUrl) {
                  <img [src]="p.photoUrl" alt="" class="size-full object-cover" />
                } @else {
                  {{ initial() }}
                }
              </span>
              <div class="flex flex-col gap-1">
                <strong class="text-heading font-semibold"
                  ><bdi>{{ p.name }}</bdi></strong
                >
                @if (values().headline.trim(); as headline) {
                  <span class="text-body text-muted"
                    ><bdi>{{ headline }}</bdi></span
                  >
                }
              </div>
              @if (values().bio.trim(); as bio) {
                <p class="m-0 line-clamp-4 text-caption whitespace-pre-line text-muted">
                  <bdi>{{ bio }}</bdi>
                </p>
              }
              @if (contacts().length) {
                <div class="flex flex-wrap justify-center gap-1.5">
                  @for (c of contacts(); track c) {
                    <span
                      class="rounded-full px-3 py-1 text-tag font-medium"
                      [class]="c === 'whatsapp' ? 'bg-ink text-on-ink' : 'bg-row text-fg'"
                    >
                      {{ 'publicPage.networks.' + c | transloco }}
                    </span>
                  }
                </div>
              }
            </div>
            <div class="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card">
              <span class="text-caption text-muted">{{ 'publicPage.address' | transloco }}</span>
              <bdi class="num text-caption font-medium break-all" dir="ltr">{{ address() }}</bdi>
              <div class="flex flex-wrap gap-2">
                <a
                  appButton
                  variant="ink"
                  size="sm"
                  [href]="pageUrl()"
                  target="_blank"
                  rel="noopener"
                >
                  <app-icon name="external-link" [size]="15" class="rtl:-scale-x-100" />{{
                    'publicPage.open' | transloco
                  }}
                </a>
                <button
                  appButton
                  type="button"
                  variant="outline"
                  size="sm"
                  [done]="copied()"
                  (click)="copy()"
                >
                  {{ (copied() ? 'publicPage.copied' : 'publicPage.copy') | transloco }}
                </button>
                <a
                  appButton
                  variant="ghost"
                  size="sm"
                  [href]="shareUrl()"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <app-icon name="chat" [size]="15" />{{ 'publicPage.share' | transloco }}
                </a>
              </div>
              <span class="text-caption text-muted">{{ 'publicPage.savedFirst' | transloco }}</span>
            </div>
          </aside>
        </div>
      }
    </div>
  `,
})
export class PublicPageSettingsPage implements OnInit {
  private readonly api = inject(PublicPageApi);
  private readonly workspace = inject(WorkspaceContext);
  protected readonly canOwnPlatform = this.workspace.can('workspace.own_platform.manage');
  /** A center's page is at /c/ and orders its teachers (M5.4a). */
  protected readonly isCenter = computed(
    () => this.workspace.access()?.workspace.type === 'CENTER',
  );
  private readonly prefix = computed(() => (this.isCenter() ? 'c' : 't'));
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly headlineMax = HEADLINE_MAX;
  protected readonly bioMax = BIO_MAX;
  protected readonly networks = SOCIAL_NETWORKS;
  protected readonly examples = EXAMPLES;
  protected readonly photoTypes = PHOTO_TYPES.join(',');

  protected readonly page = signal<PublicPageSettings | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly saved = signal(false);
  protected readonly picked = signal<File | null>(null);
  protected readonly photoBusy = signal(false);
  protected readonly photoError = signal<string | null>(null);

  protected readonly form = this.fb.group({
    headline: ['', maxLength(HEADLINE_MAX)],
    bio: ['', maxLength(BIO_MAX)],
    whatsapp: ['', phone],
    facebook: ['', link('facebook')],
    youtube: ['', link('youtube')],
    tiktok: ['', link('tiktok')],
    telegram: ['', link('telegram')],
    inDirectory: true,
    acceptsBookings: true,
  });
  protected readonly state = new FormState(this.form);
  protected readonly values = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  }) as () => ReturnType<typeof this.form.getRawValue>;

  protected readonly initial = computed(() => this.page()?.name.trim().charAt(0) ?? '');
  protected readonly address = computed(
    () => `${location.host}/${this.prefix()}/${this.page()?.slug ?? ''}`,
  );
  protected readonly pageUrl = computed(
    () => `${location.origin}/${this.prefix()}/${this.page()?.slug ?? ''}`,
  );
  protected readonly shareUrl = computed(
    () => `https://wa.me/?text=${encodeURIComponent(this.pageUrl())}`,
  );
  protected readonly copied = signal(false);
  /** The contacts that will show, in the page's order. */
  protected readonly contacts = computed(() => {
    const v = this.values();
    const shown: string[] = [];
    if (v.whatsapp?.trim()) shown.push('whatsapp');
    for (const n of SOCIAL_NETWORKS) if (v[n]?.trim()) shown.push(n);
    return shown;
  });

  constructor() {
    this.form.valueChanges.subscribe(() => this.saved.set(false));
  }

  ngOnInit(): void {
    void this.load();
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.pageUrl());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // No clipboard (an old browser or a denied permission): the address is shown to copy by hand.
    }
  }

  protected count(field: 'headline' | 'bio'): number {
    return (this.values()[field] ?? '').trim().length;
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.fill(await this.api.get());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async save(): Promise<void> {
    const v = this.form.getRawValue();
    const ok = await this.state.submit(async () => {
      try {
        this.fill(
          await this.api.save({
            version: this.page()!.version,
            headline: v.headline,
            bio: v.bio,
            whatsapp: v.whatsapp,
            links: {
              facebook: v.facebook,
              youtube: v.youtube,
              tiktok: v.tiktok,
              telegram: v.telegram,
            },
            inDirectory: v.inDirectory,
            acceptsBookings: v.acceptsBookings,
          }),
        );
      } catch (e) {
        const error = toApiError(e);
        // Saved elsewhere meanwhile: take the new version, so saving again applies this form.
        if (error.code === 'VERSION_CONFLICT') {
          const fresh = await this.api.get().catch(() => null);
          if (fresh) this.page.update((p) => (p ? { ...p, version: fresh.version } : p));
        }
        // "links.youtube" from the API is the "youtube" field here.
        throw new ApiError(
          error.code,
          error.status,
          error.fieldErrors.map((f) => ({ ...f, field: f.field.replace(/^links\./, '') })),
        );
      }
    });
    this.saved.set(ok);
  }

  protected pick(field: HTMLInputElement): void {
    const file = field.files?.[0];
    field.value = '';
    this.photoError.set(null);
    if (!file) return;
    if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
      this.photoProblem('publicPage.photo.wrongType');
    } else if (file.size > PHOTO_SOURCE_MAX_BYTES) {
      this.photoProblem('publicPage.photo.tooBig');
    } else {
      this.picked.set(file);
    }
  }

  protected photoProblem(key: string): void {
    this.picked.set(null);
    this.photoError.set(key);
  }

  protected async uploadPhoto(blob: Blob): Promise<void> {
    await this.photo(() => this.api.setPhoto(blob));
  }

  protected async removePhoto(): Promise<void> {
    await this.photo(() => this.api.removePhoto());
  }

  private async photo(call: () => Promise<PublicPageSettings>): Promise<void> {
    if (this.photoBusy()) return;
    this.photoBusy.set(true);
    this.photoError.set(null);
    try {
      const page = await call();
      // Only the photo and the version change; typed text stays as it is.
      this.page.set(page);
      this.picked.set(null);
    } catch (e) {
      this.photoError.set(toApiError(e).messageKey);
    } finally {
      this.photoBusy.set(false);
    }
  }

  private fill(page: PublicPageSettings): void {
    this.page.set(page);
    this.form.reset({
      headline: page.headline ?? '',
      bio: page.bio ?? '',
      // Shown the way Egyptians write it: 010…
      whatsapp: page.whatsapp ? page.whatsapp.replace(/^\+20/, '0') : '',
      facebook: page.links.facebook ?? '',
      youtube: page.links.youtube ?? '',
      tiktok: page.links.tiktok ?? '',
      telegram: page.links.telegram ?? '',
      inDirectory: page.inDirectory,
      acceptsBookings: page.acceptsBookings,
    });
  }
}
