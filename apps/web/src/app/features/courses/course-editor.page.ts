import {
  CdkDrag,
  type CdkDragDrop,
  CdkDragHandle,
  CdkDragPlaceholder,
  CdkDropList,
} from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type {
  CourseDetail,
  LessonKind,
  LessonOutline,
  LessonWatchStats,
  MediaSummary,
  UnitOutline,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxDurationPipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { LessonTextForm } from '../assistant/lesson-text';
import { CourseTeachers } from '../centers/course-teachers';
import { PriceCard } from '../commerce/price-card';
import { TeachingApi } from '../workspace-settings/settings.api';
import { Alert } from '../../shared/ui/alert';
import { Autofocus } from '../../shared/ui/autofocus';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { CourseChips } from './course-chips';
import { CourseForm } from './course-form';
import { CoursePublish } from './course-publish';
import { CoursesApi, type CourseFields } from './courses.api';
import { LessonMedia } from './lesson-media';
import { LessonRelease } from './lesson-release';
import { moveLesson, moveUnit, sameOrder } from './outline';
import { UploadQueue } from './upload-queue';

type Notice = { tone: 'error' | 'success' | 'info'; key: string } | null;

/** Codes after which the page reloads the course: someone else changed it meanwhile. */
const STALE = new Set([
  'OUTLINE_CHANGED',
  'VERSION_CONFLICT',
  'UNIT_NOT_FOUND',
  'LESSON_NOT_FOUND',
]);

/**
 * A course's outline (M1.1): units and lessons, added, renamed and deleted in place, reordered by
 * dragging (or with the arrow buttons, for keyboards). Every change is saved at once.
 */
@Component({
  selector: 'app-course-editor-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PriceCard,
    CourseTeachers,
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxNumberPipe,
    LxCountPipe,
    LxDurationPipe,
    CdkDropList,
    CdkDrag,
    CdkDragHandle,
    CdkDragPlaceholder,
    Alert,
    Autofocus,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    CourseChips,
    CourseForm,
    CoursePublish,
    LessonMedia,
    LessonTextForm,
    LessonRelease,
  ],
  template: `
    <div class="mx-auto flex max-w-[960px] flex-col gap-5">
      <a
        routerLink=".."
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'courses.title' | transloco
        }}
      </a>

      @if (loading()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (course(); as c) {
        <!-- Header -->
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="flex min-w-0 flex-col gap-2">
            <app-course-chips [course]="c" />
            <h1 class="m-0 text-title font-semibold break-words">
              <bdi>{{ c.title }}</bdi>
            </h1>
            <p class="m-0 text-caption text-muted">
              {{ taxonomy.gradeName(c.gradeLevelId) }} · {{ taxonomy.subjectName(c.subjectId) }}
              <span class="num">
                · {{ 'courses.updated' | transloco: { date: (c.updatedAt | lxDate) } }}</span
              >
            </p>
            @if (c.description && !editingDetails()) {
              <p class="m-0 max-w-2xl text-body whitespace-pre-line">
                <bdi>{{ c.description }}</bdi>
              </p>
            }
          </div>
          <div class="flex flex-wrap items-center gap-2">
            @if (canEdit && !editingDetails()) {
              <button
                appButton
                type="button"
                variant="outline"
                size="sm"
                (click)="editingDetails.set(true)"
              >
                <app-icon name="pencil" [size]="16" />{{ 'courses.editDetails' | transloco }}
              </button>
            }
            @if (canDelete) {
              @if (confirming() === 'course') {
                <span class="flex items-center gap-2 rounded-full bg-accent-soft py-1 ps-3 pe-1">
                  <span class="text-caption text-accent-text">{{
                    'courses.deleteCourseConfirm' | transloco
                  }}</span>
                  <button
                    appButton
                    type="button"
                    variant="accent"
                    size="sm"
                    [loading]="busy()"
                    (click)="deleteCourse()"
                  >
                    {{ 'courses.delete' | transloco }}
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
                  (click)="confirming.set('course')"
                >
                  <app-icon name="trash" [size]="16" />{{ 'courses.deleteCourse' | transloco }}
                </button>
              }
            }
          </div>
        </div>

        @if (editingDetails()) {
          <section class="rounded-card bg-card p-5 shadow-card">
            <app-course-form
              [initial]="detailsFields()"
              [submitLabel]="'common.save' | transloco"
              [cancelable]="true"
              [save]="saveDetails"
              (cancelled)="editingDetails.set(false)"
            />
          </section>
        }

        <app-course-publish
          [course]="c"
          [canPublish]="canPublish"
          (changed)="course.set($event)"
          (stale)="refresh()"
        />

        @if (isCenter()) {
          <!-- A center's course: its teachers (M5.2, R3) -->
          <app-course-teachers [course]="c" (changed)="course.set($event)" />
        }

        <!-- Price and access (M2.1) -->
        <app-price-card [owner]="{ kind: 'courses', id: c.id }" [canEdit]="canPrice" />

        <!-- Outline -->
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-col">
              <h2 class="m-0 text-heading font-semibold">{{ 'courses.outline' | transloco }}</h2>
              <span class="num text-caption text-muted">
                {{ c.unitCount | lxCount: 'courses.unitCount' }} ·
                {{ c.lessonCount | lxCount: 'courses.lessonCount' }}
              </span>
            </div>
            @if (canEdit && c.units.length > 1) {
              <span class="text-caption text-muted">{{ 'courses.dragHint' | transloco }}</span>
            }
          </div>

          <!-- Fixed order (M3.4): each item opens after the one before is finished. -->
          <div class="flex items-start gap-2.5 rounded-row bg-row px-4 py-3 text-caption">
            <input
              #orderBox
              id="course-fixed-order"
              type="checkbox"
              class="lx-checkbox mt-px"
              [checked]="c.fixedOrder"
              [disabled]="!canEdit || savingOrder()"
              (change)="setFixedOrder(orderBox.checked)"
            />
            <label for="course-fixed-order" class="flex cursor-pointer flex-col gap-0.5">
              <span class="font-medium">{{ 'courses.fixedOrder' | transloco }}</span>
              <span class="text-muted">{{ 'courses.fixedOrderHint' | transloco }}</span>
            </label>
          </div>

          @if (notice(); as n) {
            <app-alert [tone]="n.tone">{{ n.key | transloco }}</app-alert>
          }

          @if (!c.units.length && !addingUnit()) {
            <app-empty-state
              icon="layers"
              [title]="'courses.noUnitsTitle' | transloco"
              [body]="'courses.noUnitsBody' | transloco"
            >
              @if (canEdit) {
                <button
                  appButton
                  type="button"
                  variant="ink"
                  class="mt-2"
                  (click)="addingUnit.set(true)"
                >
                  <app-icon name="plus" [size]="18" />{{ 'courses.addUnit' | transloco }}
                </button>
              }
            </app-empty-state>
          }

          <ol
            cdkDropList
            [cdkDropListData]="c.units"
            [cdkDropListDisabled]="!canEdit || busy()"
            cdkDropListLockAxis="y"
            (cdkDropListDropped)="dropUnit($event)"
            class="m-0 flex list-none flex-col gap-3 p-0"
          >
            @for (unit of c.units; track unit.id; let u = $index; let firstUnit = $first) {
              <li
                cdkDrag
                [cdkDragData]="unit"
                class="flex flex-col gap-2 rounded-row bg-row p-3"
                [attr.aria-label]="('courses.unitN' | transloco: { n: u + 1 }) + ': ' + unit.title"
              >
                <div *cdkDragPlaceholder class="h-14 rounded-row bg-track"></div>
                <!-- Unit header -->
                <div class="flex items-center gap-2">
                  @if (canEdit) {
                    <span
                      cdkDragHandle
                      class="flex size-8 flex-none cursor-grab items-center justify-center rounded-full text-muted hover:bg-card active:cursor-grabbing"
                      [attr.aria-hidden]="true"
                    >
                      <app-icon name="grip" [size]="18" [stroke]="2.6" />
                    </span>
                  }
                  <span
                    class="num flex-none rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink"
                  >
                    {{ 'courses.unitN' | transloco: { n: (u + 1 | lxNumber) } }}
                  </span>
                  @if (renamingUnit() === unit.id) {
                    <input
                      #renameInput
                      appAutofocus
                      class="lx-input h-9 min-w-0 flex-1 bg-card"
                      [value]="unit.title"
                      maxlength="120"
                      [attr.aria-label]="'courses.unitTitle' | transloco"
                      (keydown.enter)="renameUnit(unit, renameInput.value)"
                      (keydown.escape)="renamingUnit.set(null)"
                    />
                    <button
                      appButton
                      type="button"
                      variant="ink"
                      size="sm"
                      [loading]="busy()"
                      (click)="renameUnit(unit, renameInput.value)"
                    >
                      {{ 'common.save' | transloco }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="renamingUnit.set(null)"
                    >
                      {{ 'common.cancel' | transloco }}
                    </button>
                  } @else {
                    <h3 class="m-0 min-w-0 flex-1 truncate text-body font-semibold">
                      <bdi>{{ unit.title }}</bdi>
                    </h3>
                    <span class="num hidden flex-none text-caption text-muted sm:inline">
                      {{ lessonsIn(unit) | lxCount: 'courses.lessonCount' }}
                      @if (examsIn(unit); as n) {
                        · {{ n | lxCount: 'exams.count' }}
                      }
                      @if (assignmentsIn(unit); as n) {
                        · {{ n | lxCount: 'assignments.count' }}
                      }
                      @if (liveIn(unit); as n) {
                        · {{ n | lxCount: 'live.count' }}
                      }
                    </span>
                    @if (canEdit) {
                      <span class="flex flex-none items-center">
                        <button
                          type="button"
                          class="lx-icon-btn max-sm:hidden"
                          [disabled]="firstUnit || busy()"
                          [attr.aria-label]="'courses.moveUp' | transloco"
                          [title]="'courses.moveUp' | transloco"
                          (click)="shiftUnit(u, -1)"
                        >
                          <app-icon name="chevron-up" [size]="16" />
                        </button>
                        <button
                          type="button"
                          class="lx-icon-btn max-sm:hidden"
                          [disabled]="u === c.units.length - 1 || busy()"
                          [attr.aria-label]="'courses.moveDown' | transloco"
                          [title]="'courses.moveDown' | transloco"
                          (click)="shiftUnit(u, 1)"
                        >
                          <app-icon name="chevron-down" [size]="16" />
                        </button>
                        <button
                          type="button"
                          class="lx-icon-btn"
                          [attr.aria-label]="'courses.renameUnit' | transloco"
                          [title]="'courses.renameUnit' | transloco"
                          (click)="renamingUnit.set(unit.id)"
                        >
                          <app-icon name="pencil" [size]="16" />
                        </button>
                        <button
                          type="button"
                          class="lx-icon-btn"
                          [attr.aria-label]="'courses.deleteUnit' | transloco"
                          [title]="'courses.deleteUnit' | transloco"
                          (click)="confirming.set('unit:' + unit.id)"
                        >
                          <app-icon name="trash" [size]="16" />
                        </button>
                      </span>
                    }
                  }
                </div>

                @if (confirming() === 'unit:' + unit.id) {
                  <div
                    class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft px-3 py-2"
                  >
                    <span class="flex-1 text-caption text-accent-text">{{
                      (unit.lessons.length
                        ? 'courses.deleteUnitConfirm'
                        : 'courses.deleteEmptyUnit'
                      ) | transloco: { n: unit.lessons.length }
                    }}</span>
                    <button
                      appButton
                      type="button"
                      variant="accent"
                      size="sm"
                      [loading]="busy()"
                      (click)="deleteUnit(unit)"
                    >
                      {{ 'courses.delete' | transloco }}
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
                  </div>
                }

                <!-- Lessons -->
                <ol
                  cdkDropList
                  [id]="'lessons-' + unit.id"
                  [cdkDropListData]="unit"
                  [cdkDropListConnectedTo]="lessonListIds()"
                  [cdkDropListDisabled]="!canEdit || busy()"
                  (cdkDropListDropped)="dropLesson($event)"
                  class="m-0 flex min-h-2 list-none flex-col gap-1.5 p-0"
                >
                  @for (
                    lesson of unit.lessons;
                    track lesson.id;
                    let l = $index;
                    let firstLesson = $first;
                    let lastLesson = $last
                  ) {
                    <li
                      cdkDrag
                      [cdkDragData]="lesson"
                      [cdkDragDisabled]="editingLesson() === lesson.id"
                      class="rounded-row bg-card"
                    >
                      <div *cdkDragPlaceholder class="h-11 rounded-row bg-track"></div>
                      @if (editingLesson() === lesson.id) {
                        <div class="flex flex-col gap-2 p-3">
                          <input
                            #lessonTitle
                            appAutofocus
                            class="lx-input"
                            [value]="lesson.title"
                            maxlength="120"
                            [attr.aria-label]="'courses.lessonTitle' | transloco"
                            (keydown.escape)="editingLesson.set(null)"
                          />
                          <textarea
                            #lessonDescription
                            class="lx-input"
                            rows="3"
                            maxlength="2000"
                            [value]="lesson.description ?? ''"
                            [placeholder]="'courses.lessonDescription' | transloco"
                            [attr.aria-label]="'courses.lessonDescription' | transloco"
                          ></textarea>
                          <div class="flex gap-2">
                            <button
                              appButton
                              type="button"
                              variant="ink"
                              size="sm"
                              [loading]="busy()"
                              (click)="
                                saveLesson(lesson, lessonTitle.value, lessonDescription.value)
                              "
                            >
                              {{ 'common.save' | transloco }}
                            </button>
                            <button
                              appButton
                              type="button"
                              variant="ghost"
                              size="sm"
                              (click)="editingLesson.set(null)"
                            >
                              {{ 'common.cancel' | transloco }}
                            </button>
                          </div>
                          <app-lesson-media
                            [lesson]="lesson"
                            [canUpload]="canUpload"
                            (mediaChange)="setLessonMedia(lesson.id, $event)"
                          />
                          @if (lesson.kind === 'LESSON') {
                            <app-lesson-text
                              [lesson]="lesson"
                              (changedLesson)="replaceLesson($event)"
                              (stale)="refresh()"
                            />
                          }
                          @if (canPublish) {
                            <app-lesson-release
                              [lesson]="lesson"
                              (released)="replaceLesson($event)"
                              (stale)="refresh()"
                            />
                          }
                        </div>
                      } @else {
                        <div class="flex items-center gap-2 py-1.5 ps-2 pe-1.5">
                          @if (canEdit) {
                            <span
                              cdkDragHandle
                              class="flex size-7 flex-none cursor-grab items-center justify-center rounded-full text-muted hover:bg-row active:cursor-grabbing"
                              [attr.aria-hidden]="true"
                            >
                              <app-icon name="grip" [size]="16" [stroke]="2.6" />
                            </span>
                          }
                          <span class="num w-9 flex-none text-caption text-muted"
                            >{{ u + 1 | lxNumber }}.{{ l + 1 | lxNumber }}</span
                          >
                          @if (lesson.exam; as exam) {
                            <span
                              class="flex size-7 flex-none items-center justify-center rounded-full bg-accent-soft text-accent-text"
                              [title]="'exams.item' | transloco"
                            >
                              <app-icon name="exam" [size]="15" />
                            </span>
                          } @else if (lesson.assignment) {
                            <span
                              class="flex size-7 flex-none items-center justify-center rounded-full bg-row text-fg"
                              [title]="'assignments.item' | transloco"
                            >
                              <app-icon name="homework" [size]="15" />
                            </span>
                          }
                          <span class="flex min-w-0 flex-1 flex-col">
                            <span class="truncate text-body"
                              ><bdi>{{ lesson.title }}</bdi></span
                            >
                            @if (lesson.exam; as exam) {
                              <span class="num truncate text-caption text-muted">
                                @if (exam.questionCount) {
                                  {{ exam.questionCount | lxCount: 'exams.questionCount' }} ·
                                  {{ exam.totalPoints | lxCount: 'exams.pointCount' }}
                                  @if (exam.durationMinutes) {
                                    · {{ exam.durationMinutes | lxCount: 'exams.minuteCount' }}
                                  }
                                } @else {
                                  {{ 'exams.noQuestionsYet' | transloco }}
                                }
                                @if (afterPart(unit, lesson); as n) {
                                  · {{ 'exams.afterPartShort' | transloco: { n } }}
                                }
                              </span>
                            } @else if (lesson.assignment; as a) {
                              <span class="num truncate text-caption text-muted">
                                @if (a.type === 'QUESTIONS') {
                                  <!-- Questions (M3.5b): hidden from students until they exist. -->
                                  @if (a.questionCount) {
                                    {{ a.questionCount | lxCount: 'exams.questionCount' }} ·
                                    {{ a.maxScore | lxCount: 'exams.pointCount' }} ·
                                  } @else {
                                    {{ 'exams.noQuestionsYet' | transloco }} ·
                                  }
                                } @else {
                                  {{ a.maxScore | lxCount: 'exams.pointCount' }} ·
                                }
                                @if (a.dueAt) {
                                  {{
                                    'assignments.dueShort'
                                      | transloco: { date: (a.dueAt | lxDate: shortWhen) }
                                  }}
                                } @else {
                                  {{ 'assignments.noDue' | transloco }}
                                }
                              </span>
                            } @else if (lesson.description) {
                              <span class="truncate text-caption text-muted"
                                ><bdi>{{ lesson.description }}</bdi></span
                              >
                            }
                          </span>
                          @if (lesson.isFreePreview) {
                            <span
                              class="flex flex-none items-center gap-1 rounded-full bg-positive-soft px-2 py-0.5 text-tag font-medium text-positive"
                            >
                              <app-icon name="unlock" [size]="12" /><span class="max-sm:sr-only">{{
                                'courses.release.chip.free' | transloco
                              }}</span>
                            </span>
                          }
                          @if (lesson.visibility === 'HIDDEN') {
                            <span
                              class="flex flex-none items-center gap-1 rounded-full bg-row px-2 py-0.5 text-tag font-medium text-muted"
                            >
                              <app-icon name="eye-off" [size]="12" /><span class="max-sm:sr-only">{{
                                'courses.release.chip.hidden' | transloco
                              }}</span>
                            </span>
                          } @else if (waiting(lesson)) {
                            <span
                              class="num flex flex-none items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                              [title]="lesson.releaseAt | lxDate: when"
                            >
                              <app-icon name="calendar" [size]="12" /><span
                                class="max-sm:sr-only"
                                >{{
                                  'courses.release.chip.on'
                                    | transloco: { date: (lesson.releaseAt | lxDate: shortWhen) }
                                }}</span
                              >
                            </span>
                          }
                          @if (lesson.live; as x) {
                            <!-- A class without a time is not shown to students (M7.1). -->
                            <span
                              class="num flex flex-none items-center gap-1 rounded-full px-2 py-0.5 text-tag font-medium"
                              [class]="
                                x.state === 'LIVE'
                                  ? 'bg-positive-soft text-positive'
                                  : x.startsAt
                                    ? 'bg-row text-muted'
                                    : 'bg-accent-soft text-accent-text'
                              "
                            >
                              <app-icon name="live" [size]="12" />{{
                                x.state === 'LIVE'
                                  ? ('live.state.LIVE' | transloco)
                                  : x.startsAt
                                    ? (x.startsAt | lxDate: shortWhen)
                                    : ('live.noTime' | transloco)
                              }}
                            </span>
                          }
                          @if (lesson.assignment?.waiting; as n) {
                            <span
                              class="num flex flex-none items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                              [title]="'assignments.waitingTitle' | transloco: { n }"
                            >
                              <app-icon name="inbox" [size]="12" />{{ n | lxNumber }}
                            </span>
                          }
                          @if (watched(lesson.id); as w) {
                            <!-- Students who opened and finished it; the team is not counted (M1.5b). -->
                            <span
                              class="num hidden flex-none items-center gap-1 text-tag text-muted md:flex"
                              [title]="
                                'courses.watchStatsTitle'
                                  | transloco: { n: w.watchers, m: w.completed }
                              "
                            >
                              <app-icon name="user" [size]="13" />{{
                                'courses.watchStats' | transloco: { n: w.watchers, m: w.completed }
                              }}
                            </span>
                          }
                          @if (mediaStats(lesson); as m) {
                            <span
                              class="num hidden flex-none items-center gap-3 text-tag text-muted sm:flex"
                            >
                              @if (m.uploading) {
                                <span class="font-medium text-fg">{{
                                  'media.uploadingShort' | transloco
                                }}</span>
                              }
                              @if (m.videos) {
                                <span
                                  class="flex items-center gap-1"
                                  [title]="'media.videoCount' | transloco: { n: m.videos }"
                                >
                                  <app-icon name="film" [size]="14" />{{ m.seconds | lxDuration }}
                                </span>
                              }
                              @if (m.documents) {
                                <span
                                  class="flex items-center gap-1"
                                  [title]="'media.documentCount' | transloco: { n: m.documents }"
                                >
                                  <app-icon name="file" [size]="14" />{{ m.documents | lxNumber }}
                                </span>
                              }
                              @if (m.failed) {
                                <span class="flex items-center gap-1 text-accent-text">
                                  <app-icon name="alert" [size]="14" />{{ m.failed | lxNumber }}
                                </span>
                              }
                            </span>
                          }
                          @if (lesson.kind === 'EXAM') {
                            <!-- Settings, questions and the student's view are on the exam's page. -->
                            <a
                              class="lx-icon-btn flex-none"
                              [routerLink]="['..', courseId(), 'exams', lesson.id]"
                              [attr.aria-label]="'exams.open' | transloco"
                              [title]="'exams.open' | transloco"
                            >
                              <app-icon name="pencil" [size]="16" />
                            </a>
                          } @else if (lesson.kind === 'ASSIGNMENT') {
                            <!-- Settings and hand-ins are on the assignment's page (M3.5a). -->
                            <a
                              class="lx-icon-btn flex-none"
                              [routerLink]="['..', courseId(), 'assignments', lesson.id]"
                              [attr.aria-label]="'assignments.open' | transloco"
                              [title]="'assignments.open' | transloco"
                            >
                              <app-icon name="pencil" [size]="16" />
                            </a>
                          } @else if (lesson.kind === 'LIVE') {
                            <!-- Its time, settings and room are on the class's page (M7.1). -->
                            <a
                              class="lx-icon-btn flex-none"
                              [routerLink]="['..', courseId(), 'live', lesson.id]"
                              [attr.aria-label]="'live.openPage' | transloco"
                              [title]="'live.openPage' | transloco"
                            >
                              <app-icon name="pencil" [size]="16" />
                            </a>
                          } @else {
                            <!-- Preview as students see it; the team's watching is not counted (M1.5a). -->
                            <a
                              class="lx-icon-btn flex-none"
                              target="_blank"
                              [routerLink]="['/t', workspaceSlug, 'c', courseId(), 'l', lesson.id]"
                              [attr.aria-label]="'courses.previewLesson' | transloco"
                              [title]="'courses.previewLesson' | transloco"
                            >
                              <app-icon name="play" [size]="15" />
                            </a>
                          }
                          @if (canEdit) {
                            <span class="flex flex-none items-center">
                              <button
                                type="button"
                                class="lx-icon-btn max-sm:hidden"
                                [disabled]="firstLesson || busy()"
                                [attr.aria-label]="'courses.moveUp' | transloco"
                                [title]="'courses.moveUp' | transloco"
                                (click)="shiftLesson(unit, l, -1)"
                              >
                                <app-icon name="chevron-up" [size]="16" />
                              </button>
                              <button
                                type="button"
                                class="lx-icon-btn max-sm:hidden"
                                [disabled]="lastLesson || busy()"
                                [attr.aria-label]="'courses.moveDown' | transloco"
                                [title]="'courses.moveDown' | transloco"
                                (click)="shiftLesson(unit, l, 1)"
                              >
                                <app-icon name="chevron-down" [size]="16" />
                              </button>
                              @if (lesson.kind === 'LESSON') {
                                <button
                                  type="button"
                                  class="lx-icon-btn"
                                  [attr.aria-label]="'courses.editLesson' | transloco"
                                  [title]="'courses.editLesson' | transloco"
                                  (click)="editingLesson.set(lesson.id)"
                                >
                                  <app-icon name="pencil" [size]="16" />
                                </button>
                              }
                              <button
                                type="button"
                                class="lx-icon-btn"
                                [attr.aria-label]="'courses.deleteLesson' | transloco"
                                [title]="'courses.deleteLesson' | transloco"
                                (click)="confirming.set('lesson:' + lesson.id)"
                              >
                                <app-icon name="trash" [size]="16" />
                              </button>
                            </span>
                          }
                        </div>
                        @if (confirming() === 'lesson:' + lesson.id) {
                          <div
                            class="flex flex-wrap items-center gap-2 rounded-b-row bg-accent-soft px-3 py-2"
                          >
                            <span class="flex flex-1 flex-col text-caption text-accent-text">
                              <span>{{
                                (lesson.kind === 'EXAM'
                                  ? 'exams.deleteConfirm'
                                  : lesson.kind === 'ASSIGNMENT'
                                    ? 'assignments.deleteConfirm'
                                    : lesson.kind === 'LIVE'
                                      ? 'live.deleteConfirm'
                                      : 'courses.deleteLessonConfirm'
                                ) | transloco
                              }}</span>
                              @if (watched(lesson.id); as w) {
                                <span class="num font-medium">{{
                                  'courses.deleteWatchedWarning' | transloco: { n: w.watchers }
                                }}</span>
                              }
                            </span>
                            <button
                              appButton
                              type="button"
                              variant="accent"
                              size="sm"
                              [loading]="busy()"
                              (click)="deleteLesson(lesson)"
                            >
                              {{ 'courses.delete' | transloco }}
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
                          </div>
                        }
                      }
                    </li>
                  }
                </ol>

                @if (canEdit) {
                  @if (addingLessonTo() === unit.id) {
                    <div class="flex flex-wrap items-center gap-2">
                      <input
                        #newLesson
                        appAutofocus
                        class="lx-input h-9 min-w-0 flex-1 bg-card"
                        maxlength="120"
                        [placeholder]="addingPlaceholder() | transloco"
                        [attr.aria-label]="addingPlaceholder() | transloco"
                        (keydown.enter)="addLesson(unit, newLesson)"
                        (keydown.escape)="addingLessonTo.set(null)"
                      />
                      <button
                        appButton
                        type="button"
                        variant="ink"
                        size="sm"
                        [loading]="busy()"
                        (click)="addLesson(unit, newLesson)"
                      >
                        {{ 'courses.add' | transloco }}
                      </button>
                      <button
                        appButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        (click)="addingLessonTo.set(null)"
                      >
                        {{ 'common.cancel' | transloco }}
                      </button>
                    </div>
                  } @else {
                    <span class="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        class="flex items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 text-caption font-medium text-muted hover:bg-card hover:text-fg"
                        (click)="startAdding(unit.id, 'LESSON')"
                      >
                        <app-icon name="plus" [size]="14" [stroke]="2.2" />{{
                          'courses.addLesson' | transloco
                        }}
                      </button>
                      <button
                        type="button"
                        class="flex items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 text-caption font-medium text-muted hover:bg-card hover:text-fg"
                        (click)="startAdding(unit.id, 'EXAM')"
                      >
                        <app-icon name="exam" [size]="14" [stroke]="2.2" />{{
                          'exams.add' | transloco
                        }}
                      </button>
                      <button
                        type="button"
                        class="flex items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 text-caption font-medium text-muted hover:bg-card hover:text-fg"
                        (click)="startAdding(unit.id, 'ASSIGNMENT')"
                      >
                        <app-icon name="homework" [size]="14" [stroke]="2.2" />{{
                          'assignments.add' | transloco
                        }}
                      </button>
                      @if (c.liveReady) {
                        <button
                          type="button"
                          class="flex items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 text-caption font-medium text-muted hover:bg-card hover:text-fg"
                          (click)="startAdding(unit.id, 'LIVE')"
                        >
                          <app-icon name="live" [size]="14" [stroke]="2.2" />{{
                            'live.add' | transloco
                          }}
                        </button>
                      }
                    </span>
                  }
                }
              </li>
            }
          </ol>

          @if (canEdit && (c.units.length || addingUnit())) {
            @if (addingUnit()) {
              <div class="flex flex-wrap items-center gap-2 rounded-row bg-row p-3">
                <input
                  #newUnit
                  appAutofocus
                  class="lx-input h-9 min-w-0 flex-1 bg-card"
                  maxlength="120"
                  [placeholder]="'courses.unitTitle' | transloco"
                  [attr.aria-label]="'courses.unitTitle' | transloco"
                  (keydown.enter)="addUnit(newUnit)"
                  (keydown.escape)="addingUnit.set(false)"
                />
                <button
                  appButton
                  type="button"
                  variant="ink"
                  size="sm"
                  [loading]="busy()"
                  (click)="addUnit(newUnit)"
                >
                  {{ 'courses.add' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  (click)="addingUnit.set(false)"
                >
                  {{ 'common.cancel' | transloco }}
                </button>
              </div>
            } @else {
              <button
                appButton
                type="button"
                variant="outline"
                class="self-start"
                (click)="addingUnit.set(true)"
              >
                <app-icon name="plus" [size]="18" />{{ 'courses.addUnit' | transloco }}
              </button>
            }
          }
        </section>
      }
    </div>
  `,
})
export class CourseEditorPage implements OnInit {
  private readonly api = inject(CoursesApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly workspace = inject(WorkspaceContext);
  protected readonly taxonomy = inject(Taxonomy);

  /** Route parameter (component input binding). */
  readonly courseId = input.required<string>();

  /** The teacher's address, for the lesson preview links. */
  protected readonly workspaceSlug =
    this.route.pathFromRoot.map((r) => r.snapshot.paramMap.get('slug')).find(Boolean) ?? '';
  protected readonly canEdit = this.workspace.can('content.course.edit');
  protected readonly canDelete = this.workspace.can('content.course.delete');
  protected readonly canUpload = this.workspace.can('content.media.upload');
  protected readonly canPublish = this.workspace.can('content.lesson.publish');
  protected readonly canPrice = this.workspace.can('commerce.price.edit');
  protected readonly isCenter = () => this.workspace.access()?.workspace.type === 'CENTER';
  protected readonly when = CAIRO_DATE_TIME;
  protected readonly shortWhen: Intl.DateTimeFormatOptions = {
    timeZone: CAIRO_DATE_TIME.timeZone,
    day: 'numeric',
    month: 'short',
  };
  private readonly queue = inject(UploadQueue);
  private readonly teaching = inject(TeachingApi);
  protected readonly watchStats = signal<Map<string, LessonWatchStats>>(new Map());

  protected readonly course = signal<CourseDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly notice = signal<Notice>(null);

  protected readonly editingDetails = signal(false);
  protected readonly addingUnit = signal(false);
  protected readonly addingLessonTo = signal<string | null>(null);
  /** What the open add field makes: a lesson or an exam (M3.1). */
  protected readonly addingKind = signal<LessonKind>('LESSON');
  protected readonly renamingUnit = signal<string | null>(null);
  protected readonly editingLesson = signal<string | null>(null);
  /** What waits for a delete confirmation: 'course', 'unit:<id>' or 'lesson:<id>'. */
  protected readonly confirming = signal<string | null>(null);

  protected readonly detailsFields = computed<Partial<CourseFields> | null>(() => {
    const c = this.course();
    return c
      ? {
          title: c.title,
          kind: c.kind,
          gradeLevelId: c.gradeLevelId,
          subjectId: c.subjectId,
          description: c.description ?? '',
        }
      : null;
  });

  protected readonly lessonListIds = computed(() =>
    (this.course()?.units ?? []).map((u) => `lessons-${u.id}`),
  );

  constructor() {
    // A file finished uploading (or was refused): show the lesson's current list.
    this.queue.finished.pipe(takeUntilDestroyed()).subscribe(({ lessonId }) => {
      if (this.course()?.units.some((u) => u.lessons.some((l) => l.id === lessonId))) {
        void this.refresh();
      }
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  /** A lesson set to its own time that has not come yet. */
  protected waiting(lesson: LessonOutline): boolean {
    return (
      lesson.visibility === 'SCHEDULED' &&
      !!lesson.releaseAt &&
      Date.parse(lesson.releaseAt) > Date.now()
    );
  }

  protected replaceLesson(updated: LessonOutline): void {
    this.course.update((c) =>
      c
        ? {
            ...c,
            units: c.units.map((u) => ({
              ...u,
              lessons: u.lessons.map((l) => (l.id === updated.id ? updated : l)),
            })),
          }
        : c,
    );
  }

  /** Small summary next to a lesson's name; null when there is nothing to show. */
  protected mediaStats(lesson: LessonOutline) {
    const ready = lesson.media.filter((m) => m.status === 'READY');
    const stats = {
      videos: ready.filter((m) => m.kind === 'VIDEO').length,
      seconds: ready.reduce((total, m) => total + (m.durationSeconds ?? 0), 0),
      documents: ready.filter((m) => m.kind === 'DOCUMENT').length,
      failed: lesson.media.filter((m) => m.status === 'FAILED').length,
      uploading: this.queue.uploads().some((u) => u.lessonId === lesson.id && u.state !== 'failed'),
    };
    return stats.videos || stats.documents || stats.failed || stats.uploading ? stats : null;
  }

  protected setLessonMedia(lessonId: string, media: MediaSummary[]): void {
    this.course.update((c) =>
      c
        ? {
            ...c,
            units: c.units.map((u) => ({
              ...u,
              lessons: u.lessons.map((l) => (l.id === lessonId ? { ...l, media } : l)),
            })),
          }
        : c,
    );
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [course] = await Promise.all([
        this.api.get(this.courseId()),
        this.taxonomy.load(),
        this.loadWatchStats(),
      ]);
      this.course.set(course);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * The part of the lesson before it that an exam follows (M3.4b), when tied to one of its videos.
   * The nearest lesson above it in the unit, over other exams, as the server reads the tie.
   */
  protected afterPart(unit: UnitOutline, item: LessonOutline): number | null {
    const videoId = item.exam?.afterMediaId;
    if (!videoId) return null;
    const at = unit.lessons.findIndex((l) => l.id === item.id);
    const lesson = unit.lessons
      .slice(0, at)
      .reverse()
      .find((l) => l.kind === 'LESSON');
    const videos = (lesson?.media ?? []).filter((m) => m.kind === 'VIDEO' && m.status === 'READY');
    const part = videos.findIndex((m) => m.id === videoId);
    return part >= 0 ? part + 1 : null;
  }

  protected readonly savingOrder = signal(false);

  protected async setFixedOrder(on: boolean): Promise<void> {
    const current = this.course()!;
    this.savingOrder.set(true);
    this.notice.set(null);
    try {
      this.course.set(await this.api.update(current.id, current.version, { fixedOrder: on }));
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'VERSION_CONFLICT') await this.refresh();
      this.notice.set({ tone: 'error', key: error.messageKey });
    } finally {
      this.savingOrder.set(false);
    }
  }

  protected readonly saveDetails = async (fields: CourseFields): Promise<void> => {
    const current = this.course()!;
    try {
      this.course.set(await this.api.update(current.id, current.version, fields));
      this.editingDetails.set(false);
      this.notice.set(null);
    } catch (e) {
      // Take the other change's version, so saving again applies this form over it.
      if (toApiError(e).code === 'VERSION_CONFLICT') await this.refresh();
      throw e;
    }
  };

  protected async deleteCourse(): Promise<void> {
    await this.run(async () => {
      await this.api.remove(this.course()!.id);
      await this.router.navigate(['..'], { relativeTo: this.route, replaceUrl: true });
    });
  }

  // ---- Units ----

  protected async addUnit(field: HTMLInputElement): Promise<void> {
    const title = field.value.trim();
    if (!this.validTitle(title)) return;
    await this.run(async () => {
      this.course.set(await this.api.addUnit(this.course()!.id, title));
      field.value = '';
      field.focus();
    });
  }

  protected async renameUnit(unit: UnitOutline, value: string): Promise<void> {
    const title = value.trim();
    if (title === unit.title) {
      this.renamingUnit.set(null);
      return;
    }
    if (!this.validTitle(title)) return;
    await this.run(async () => {
      this.course.set(await this.api.renameUnit(unit.id, title));
      this.renamingUnit.set(null);
    });
  }

  protected async deleteUnit(unit: UnitOutline): Promise<void> {
    await this.run(async () => {
      this.course.set(await this.api.removeUnit(unit.id));
      this.confirming.set(null);
    });
  }

  protected shiftUnit(index: number, delta: number): void {
    void this.reorder(moveUnit(this.course()!.units, index, index + delta));
  }

  protected dropUnit(event: CdkDragDrop<UnitOutline[]>): void {
    void this.reorder(moveUnit(this.course()!.units, event.previousIndex, event.currentIndex));
  }

  // ---- Lessons ----

  protected startAdding(unitId: string, kind: LessonKind): void {
    this.addingKind.set(kind);
    this.addingLessonTo.set(unitId);
  }

  protected lessonsIn(unit: UnitOutline): number {
    return unit.lessons.filter((l) => l.kind === 'LESSON').length;
  }

  protected examsIn(unit: UnitOutline): number {
    return unit.lessons.filter((l) => l.kind === 'EXAM').length;
  }

  protected assignmentsIn(unit: UnitOutline): number {
    return unit.lessons.filter((l) => l.kind === 'ASSIGNMENT').length;
  }

  protected liveIn(unit: UnitOutline): number {
    return unit.lessons.filter((l) => l.kind === 'LIVE').length;
  }

  protected readonly addingPlaceholder = computed(
    () =>
      ({
        LESSON: 'courses.lessonTitle',
        EXAM: 'exams.title',
        ASSIGNMENT: 'assignments.title',
        LIVE: 'live.title',
      })[this.addingKind()],
  );

  protected async addLesson(unit: UnitOutline, field: HTMLInputElement): Promise<void> {
    const title = field.value.trim();
    if (!this.validTitle(title)) return;
    const kind = this.addingKind();
    const before = new Set(unit.lessons.map((l) => l.id));
    await this.run(async () => {
      const course = await this.api.addLesson(this.course()!.id, unit.id, title, kind);
      this.course.set(course);
      if (kind !== 'LESSON') {
        // Straight to the new exam's page, to write its questions, or the settings of an
        // assignment or a live class (M7.1).
        const made = course.units
          .find((u) => u.id === unit.id)
          ?.lessons.find((l) => !before.has(l.id));
        // Their pages sit next to this one under "courses" (':courseId/exams/:examId' and so on).
        if (made) {
          await this.router.navigate(
            [
              '..',
              course.id,
              { EXAM: 'exams', ASSIGNMENT: 'assignments', LIVE: 'live' }[kind],
              made.id,
            ],
            {
              relativeTo: this.route,
            },
          );
        }
        return;
      }
      field.value = '';
      field.focus();
    });
  }

  protected async saveLesson(
    lesson: LessonOutline,
    titleValue: string,
    descriptionValue: string,
  ): Promise<void> {
    const title = titleValue.trim();
    const description = descriptionValue.trim();
    if (!this.validTitle(title)) return;
    await this.run(async () => {
      const updated = await this.api.updateLesson(lesson.id, lesson.version, {
        title,
        description,
      });
      this.replaceLesson(updated);
      this.editingLesson.set(null);
    });
  }

  /** Watch counts for a lesson someone opened, else null. */
  protected watched(lessonId: string): LessonWatchStats | null {
    const stats = this.watchStats().get(lessonId);
    return stats?.watchers ? stats : null;
  }

  private async loadWatchStats(): Promise<void> {
    try {
      const stats = await this.teaching.watchStats(this.courseId());
      this.watchStats.set(new Map(stats.map((s) => [s.lessonId, s])));
    } catch {
      // Counts are extra; the editor works without them.
    }
  }

  protected async deleteLesson(lesson: LessonOutline): Promise<void> {
    await this.run(async () => {
      this.course.set(await this.api.removeLesson(lesson.id));
      this.confirming.set(null);
    });
  }

  protected shiftLesson(unit: UnitOutline, index: number, delta: number): void {
    void this.reorder(
      moveLesson(
        this.course()!.units,
        { unitId: unit.id, index },
        { unitId: unit.id, index: index + delta },
      ),
    );
  }

  protected dropLesson(event: CdkDragDrop<UnitOutline>): void {
    void this.reorder(
      moveLesson(
        this.course()!.units,
        { unitId: event.previousContainer.data.id, index: event.previousIndex },
        { unitId: event.container.data.id, index: event.currentIndex },
      ),
    );
  }

  // ---- Helpers ----

  /** Shows the new order at once, then saves it; puts the old one back if saving fails. */
  private async reorder(units: UnitOutline[]): Promise<void> {
    const before = this.course()!;
    if (sameOrder(units, before.units)) return;
    this.course.set({ ...before, units });
    await this.run(
      async () => this.course.set(await this.api.reorder(before.id, units)),
      () => this.course.set(before),
    );
  }

  private async run(action: () => Promise<void>, undo?: () => void): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.notice.set(null);
    try {
      await action();
    } catch (e) {
      undo?.();
      const error = toApiError(e);
      if (STALE.has(error.code)) {
        await this.refresh();
        this.notice.set({ tone: 'info', key: 'courses.changedElsewhere' });
      } else {
        this.notice.set({ tone: 'error', key: error.messageKey });
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** Reloads the course without the loading skeleton. */
  protected async refresh(): Promise<void> {
    try {
      this.course.set(await this.api.get(this.courseId()));
    } catch {
      // Keep what is shown; the next action reports the problem.
    }
  }

  private validTitle(title: string): boolean {
    if (title.length >= 2) return true;
    this.notice.set({ tone: 'error', key: 'courses.titleTooShort' });
    return false;
  }
}
