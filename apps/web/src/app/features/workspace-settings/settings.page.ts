import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { TeachingApi } from './settings.api';

/**
 * Workspace settings, /w/:slug/settings (M1.5b). For now one setting: the video watermark (D10),
 * off unless the teacher turns it on. It saves as soon as it changes.
 */
@Component({
  selector: 'app-workspace-settings-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Icon, ErrorState, SkeletonRows],
  template: `
    <div class="flex flex-col gap-5">
      <h1 class="m-0 text-title font-semibold">{{ 'settings.title' | transloco }}</h1>

      <section class="flex flex-col gap-5 rounded-card bg-card p-6 shadow-card">
        <div class="flex flex-col gap-1">
          <h2 class="m-0 text-heading font-semibold">{{ 'settings.video.title' | transloco }}</h2>
          <p class="m-0 text-caption text-muted">{{ 'settings.video.intro' | transloco }}</p>
        </div>

        @if (loading()) {
          <app-skeleton-rows [rows]="3" />
        } @else if (loadError(); as e) {
          <app-error-state [messageKey]="e" (retry)="load()" />
        } @else {
          <div class="grid items-center gap-6 md:grid-cols-[minmax(0,1fr)_320px]">
            <div class="flex flex-col gap-3">
              <div class="flex items-start gap-2.5 text-caption">
                <input
                  #box
                  id="watermark"
                  type="checkbox"
                  class="lx-checkbox mt-px"
                  [checked]="watermark()"
                  [disabled]="!canEdit || saving()"
                  (change)="save(box.checked)"
                />
                <label for="watermark" class="flex cursor-pointer flex-col gap-0.5">
                  <span class="font-medium">{{ 'settings.video.watermark' | transloco }}</span>
                  <span class="text-muted">{{ 'settings.video.watermarkHint' | transloco }}</span>
                </label>
              </div>
              <p class="m-0 min-h-5 text-caption" aria-live="polite">
                @if (saving()) {
                  <span class="text-muted">{{ 'settings.saving' | transloco }}</span>
                } @else if (saveError(); as e) {
                  <span class="text-accent-text" role="alert">{{ e | transloco }}</span>
                } @else if (saved()) {
                  <span class="flex items-center gap-1 text-positive"
                    ><app-icon name="check" [size]="14" />{{ 'settings.saved' | transloco }}</span
                  >
                }
              </p>
              @if (!canEdit) {
                <p class="m-0 text-caption text-muted">{{ 'settings.readOnly' | transloco }}</p>
              }
            </div>

            <!-- What students see: a frame with the mark, dimmed when it is off. -->
            <figure class="m-0 flex flex-col gap-2">
              <div
                class="relative flex aspect-video items-center justify-center overflow-hidden rounded-row bg-[#12202e] text-white/20 transition-opacity"
                [class.opacity-50]="!watermark()"
              >
                <app-icon name="play" [size]="40" />
                @if (watermark()) {
                  <span
                    dir="auto"
                    class="absolute top-[12%] left-[8%] text-caption font-medium text-white/50 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]"
                    >{{ sample() }}</span
                  >
                }
              </div>
              <figcaption class="text-tag text-muted">
                {{
                  (watermark() ? 'settings.video.previewOn' : 'settings.video.previewOff')
                    | transloco
                }}
              </figcaption>
            </figure>
          </div>
        }
      </section>
    </div>
  `,
})
export class WorkspaceSettingsPage implements OnInit {
  private readonly api = inject(TeachingApi);
  private readonly auth = inject(AuthService);
  protected readonly canEdit = inject(WorkspaceContext).can('workspace.settings.edit');

  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly watermark = signal(false);
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly saveError = signal<string | null>(null);

  /** The mark as a student would see it, with a made-up number. */
  protected readonly sample = () => `${this.auth.user()?.fullName ?? ''} · 4821`;

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.watermark.set((await this.api.videoSettings()).watermark);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async save(on: boolean): Promise<void> {
    this.saving.set(true);
    this.saved.set(false);
    this.saveError.set(null);
    this.watermark.set(on);
    try {
      this.watermark.set((await this.api.saveVideoSettings({ watermark: on })).watermark);
      this.saved.set(true);
    } catch (e) {
      this.watermark.set(!on);
      this.saveError.set(toApiError(e).messageKey);
    } finally {
      this.saving.set(false);
    }
  }
}
