import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  COMPLAINT_TOPICS,
  type ComplaintPlace,
  type ComplaintSummary,
  type ComplaintTopic,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { FormField } from '../../shared/ui/form-field';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { type ComposedMessage, MessageComposer } from '../help/message-composer';
import { ComplaintRow } from './complaint-row';
import { ComplaintsApi } from './complaints.api';

/**
 * The complaints a person sent and a form for a new one (M6.4): a student at /learn/complaints,
 * a parent at /family/complaints (route data `area`).
 */
@Component({
  selector: 'app-my-complaints-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    FormField,
    EmptyState,
    ErrorState,
    SkeletonRows,
    MessageComposer,
    ComplaintRow,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'complaints.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'complaints.subtitle' | transloco }}</p>
      </div>
      <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section class="rounded-card bg-card p-2 shadow-card">
          @if (loadError(); as e) {
            <app-error-state [messageKey]="e" (retry)="load()" />
          } @else if (items(); as list) {
            @for (c of list; track c.id) {
              <app-complaint-row
                [complaint]="c"
                side="sender"
                [link]="['/' + area(), 'complaints', c.id]"
              />
            } @empty {
              <app-empty-state
                icon="flag"
                [title]="'complaints.none' | transloco"
                [body]="
                  (places().length ? 'complaints.noneHint' : 'complaints.noPlace') | transloco
                "
              />
            }
          } @else {
            <div class="p-2"><app-skeleton-rows [rows]="4" /></div>
          }
        </section>

        @if (places().length) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'complaints.new' | transloco }}</h2>
            <app-field for="complaint-place" [label]="'complaints.to' | transloco">
              <select
                id="complaint-place"
                class="lx-input"
                [value]="placeAt()"
                [disabled]="busy()"
                (change)="placeAt.set(+$any($event.target).value)"
              >
                @for (p of places(); track $index) {
                  <option [value]="$index">
                    {{ p.child ? p.name + ' · ' + p.child.name : p.name }}
                  </option>
                }
              </select>
            </app-field>
            <app-field for="complaint-topic" [label]="'complaints.what' | transloco">
              <select
                id="complaint-topic"
                class="lx-input"
                [value]="topic()"
                [disabled]="busy()"
                (change)="topic.set($any($event.target).value)"
              >
                @for (t of topics; track t) {
                  <option [value]="t">{{ 'complaints.topic.' + t | transloco }}</option>
                }
              </select>
            </app-field>
            <p class="m-0 text-caption text-muted">
              {{
                (topic() === 'STAFF' ? 'complaints.ownerOnly' : 'complaints.whoReads') | transloco
              }}
            </p>
            <app-message-composer
              placeholder="complaints.placeholder"
              [busy]="busy()"
              [error]="error()"
              (send)="make($event)"
            />
          </section>
        }
      </div>
    </div>
  `,
})
export class MyComplaintsPage {
  private readonly api = inject(ComplaintsApi);
  private readonly router = inject(Router);

  readonly area = input.required<'learn' | 'family'>();
  protected readonly topics = COMPLAINT_TOPICS;
  protected readonly items = signal<ComplaintSummary[] | null>(null);
  protected readonly places = signal<ComplaintPlace[]>([]);
  protected readonly loadError = signal<string | null>(null);
  protected readonly placeAt = signal(0);
  protected readonly topic = signal<ComplaintTopic>('CONTENT');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly place = computed(() => this.places()[this.placeAt()]);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    this.items.set(null);
    try {
      const [places, items] = await Promise.all([this.api.places(), this.api.mine()]);
      this.places.set(places);
      this.items.set(items);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async make(message: ComposedMessage): Promise<void> {
    const place = this.place();
    if (!place) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const made = await this.api.make(
        { slug: place.slug, childId: place.child?.id, topic: this.topic(), body: message.body },
        message.picture,
      );
      await this.router.navigate(['/' + this.area(), 'complaints', made.id]);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
