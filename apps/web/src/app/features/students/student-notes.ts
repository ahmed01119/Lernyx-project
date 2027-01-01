import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { STUDENT_NOTE_LIMITS, type StudentNote } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { SkeletonRows } from '../../shared/ui/states';
import { StudentPageApi } from './student-page.api';

/**
 * The team's private notes about a student (M4.4b, D94): the student never sees them. Pinned
 * notes come first; the author changes the words, the author or the teacher deletes.
 */
@Component({
  selector: 'app-student-notes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Button, Icon, SkeletonRows],
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-3">
      @if (canManage()) {
        <form class="flex flex-col gap-2" (submit)="$event.preventDefault(); add()">
          <textarea
            class="lx-input min-h-20 py-2"
            rows="2"
            [maxLength]="limits.body"
            [placeholder]="'studentPage.notes.placeholder' | transloco"
            [attr.aria-label]="'studentPage.notes.new' | transloco"
            [value]="draft()"
            (input)="draft.set($any($event.target).value)"
          ></textarea>
          <div>
            <button
              appButton
              type="submit"
              size="sm"
              [disabled]="!draft().trim()"
              [loading]="busy() === 'add'"
            >
              {{ 'studentPage.notes.add' | transloco }}
            </button>
          </div>
        </form>
      }
      @if (error(); as e) {
        <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
      }
      @if (notes(); as list) {
        @if (!list.length) {
          <p class="m-0 text-caption text-muted">{{ 'studentPage.notes.none' | transloco }}</p>
        }
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          @for (n of list; track n.id) {
            <li
              class="flex flex-col gap-1.5 rounded-row px-3 py-2.5"
              [class]="n.pinned ? 'bg-accent-soft' : 'bg-row'"
            >
              @if (editing() === n.id) {
                <textarea
                  class="lx-input min-h-20 py-2"
                  rows="3"
                  [maxLength]="limits.body"
                  [attr.aria-label]="'studentPage.notes.edit' | transloco"
                  [value]="editText()"
                  (input)="editText.set($any($event.target).value)"
                ></textarea>
                <div class="flex gap-2">
                  <button
                    appButton
                    type="button"
                    size="sm"
                    [disabled]="!editText().trim()"
                    [loading]="busy() === 'edit:' + n.id"
                    (click)="saveEdit(n)"
                  >
                    {{ 'common.save' | transloco }}
                  </button>
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    (click)="editing.set(null)"
                  >
                    {{ 'common.cancel' | transloco }}
                  </button>
                </div>
              } @else {
                <p class="m-0 text-caption whitespace-pre-line break-words">
                  <bdi>{{ n.body }}</bdi>
                </p>
              }
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-tag text-muted">
                @if (n.pinned) {
                  <span class="flex items-center gap-1 font-semibold text-accent-text"
                    ><app-icon name="flag" [size]="12" />{{
                      'studentPage.notes.pinned' | transloco
                    }}</span
                  >
                  ·
                }
                <bdi>{{ n.author.name }}</bdi> · <span class="num">{{ when(n.createdAt) }}</span>
                @if (n.editedAt) {
                  · {{ 'studentPage.notes.edited' | transloco }}
                }
                @if (canManage() && editing() !== n.id) {
                  <span class="ms-auto flex gap-1">
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      [loading]="busy() === 'pin:' + n.id"
                      (click)="pin(n)"
                    >
                      {{
                        (n.pinned ? 'studentPage.notes.unpin' : 'studentPage.notes.pin') | transloco
                      }}
                    </button>
                    @if (n.author.id === me()) {
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        [attr.aria-label]="'studentPage.notes.edit' | transloco"
                        (click)="startEdit(n)"
                      >
                        <app-icon name="pencil" [size]="14" />
                      </button>
                    }
                    @if (n.author.id === me() || isOwner()) {
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        [attr.aria-label]="'studentPage.notes.delete' | transloco"
                        [loading]="busy() === 'delete:' + n.id"
                        (click)="remove(n)"
                      >
                        <app-icon name="trash" [size]="14" />
                      </button>
                    }
                  </span>
                }
              </div>
            </li>
          }
        </ul>
      } @else if (!error()) {
        <app-skeleton-rows [rows]="2" />
      }
    </div>
  `,
})
export class StudentNotes implements OnInit {
  private readonly api = inject(StudentPageApi);
  private readonly language = inject(LanguageService);

  readonly studentId = input.required<string>();
  readonly canManage = input(false);
  readonly isOwner = input(false);
  readonly me = input('');

  protected readonly limits = STUDENT_NOTE_LIMITS;
  protected readonly notes = signal<StudentNote[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly draft = signal('');
  protected readonly editing = signal<string | null>(null);
  protected readonly editText = signal('');

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.notes.set(await this.api.notes(this.studentId()));
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    }
  }

  protected add(): Promise<void> {
    return this.act('add', async () => {
      await this.api.addNote(this.studentId(), this.draft().trim());
      this.draft.set('');
    });
  }

  protected startEdit(n: StudentNote): void {
    this.editText.set(n.body);
    this.editing.set(n.id);
  }

  protected saveEdit(n: StudentNote): Promise<void> {
    return this.act(`edit:${n.id}`, async () => {
      await this.api.editNote(this.studentId(), n.id, this.editText().trim());
      this.editing.set(null);
    });
  }

  protected pin(n: StudentNote): Promise<void> {
    return this.act(`pin:${n.id}`, () => this.api.pinNote(this.studentId(), n.id, !n.pinned));
  }

  protected remove(n: StudentNote): Promise<void> {
    return this.act(`delete:${n.id}`, () => this.api.deleteNote(this.studentId(), n.id));
  }

  protected when(at: string): string {
    return this.language.formatDate(at, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Africa/Cairo',
    });
  }

  /** Runs a change, then reads the list again so the order (pinned first) stays right. */
  private async act(name: string, run: () => Promise<unknown>): Promise<void> {
    this.busy.set(name);
    this.error.set(null);
    try {
      await run();
      this.notes.set(await this.api.notes(this.studentId()));
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(null);
    }
  }
}
