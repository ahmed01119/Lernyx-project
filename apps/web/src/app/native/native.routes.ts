import { inject } from '@angular/core';
import { type CanActivateFn, Router, type Routes } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { Landing, signedInGuard, signedOutGuard } from '../core/auth/guards';
import { NotInAppPage, WebsiteOnlyPage } from './native-pages';
import type { ScreenData } from './screen-guard';

/** The app opens on the signed-in person's own pages, else on signing in. */
const start: CanActivateFn = () =>
  inject(AuthService).status() === 'authenticated'
    ? inject(Landing).url()
    : inject(Router).createUrlTree(['/auth/login']);

const shell = () => import('./native-shell').then((m) => m.NativeShell);
const held = () => import('./held.page').then((m) => m.HeldPage);

/** Videos, books, exams and their answers: no screenshots (D124 rule 11). */
const secret: ScreenData = { screen: { secret: true } };
/** A class: the same, and the screen stays on, also while only the teacher's voice is heard. */
const live: ScreenData = { screen: { secret: true, awake: true } };

const accountRoute = {
  path: 'account',
  loadComponent: () => import('./native-pages').then((m) => m.NativeAccountPage),
};
const notificationsRoute = {
  path: 'notifications',
  loadComponent: () =>
    import('../features/notifications/notifications.page').then((m) => m.NotificationsPage),
};
const complaintRoute = {
  path: 'complaints/:id',
  data: { side: 'sender' },
  loadComponent: () => import('../features/complaints/complaint.page').then((m) => m.ComplaintPage),
};
const complaintsRoute = (area: 'learn' | 'family') => ({
  path: 'complaints',
  data: { area },
  loadComponent: () =>
    import('../features/complaints/my-complaints.page').then((m) => m.MyComplaintsPage),
});

/**
 * The phone app's pages (M11, D124): the student's and the parent's, at the website's addresses, so
 * links and notifications work in both. A list of its own rather than the website's with pages
 * hidden: what is not here (buying, consoles, public pages) is not in the app at all.
 */
export const nativeRoutes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [start], children: [] },
  {
    path: 'auth',
    loadComponent: () => import('../layout/auth-layout').then((m) => m.AuthLayout),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'login' },
      {
        path: 'login',
        canActivate: [signedOutGuard],
        loadComponent: () => import('../features/auth/login.page').then((m) => m.LoginPage),
      },
      {
        path: 'register',
        canActivate: [signedOutGuard],
        loadComponent: () => import('../features/auth/register.page').then((m) => m.RegisterPage),
      },
      {
        path: 'verify',
        loadComponent: () => import('../features/auth/verify.page').then((m) => m.VerifyPage),
      },
      {
        path: 'forgot',
        canActivate: [signedOutGuard],
        loadComponent: () => import('../features/auth/forgot.page').then((m) => m.ForgotPage),
      },
      {
        path: 'reset',
        loadComponent: () => import('../features/auth/reset.page').then((m) => m.ResetPage),
      },
    ],
  },
  {
    path: 'learn',
    canActivate: [signedInGuard],
    loadComponent: shell,
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('../features/home/home.pages').then((m) => m.StudentHomePage),
      },
      {
        path: 'library',
        loadComponent: () => import('../features/library/library.page').then((m) => m.LibraryPage),
      },
      {
        path: 'results',
        loadComponent: () =>
          import('../features/take/my-results.page').then((m) => m.MyResultsPage),
      },
      {
        path: 'help',
        loadComponent: () => import('../features/help/my-help.page').then((m) => m.MyHelpPage),
      },
      {
        path: 'help/:id',
        data: { side: 'student' },
        loadComponent: () =>
          import('../features/help/help-request.page').then((m) => m.HelpRequestPage),
      },
      complaintsRoute('learn'),
      complaintRoute,
      accountRoute,
      notificationsRoute,
    ],
  },
  {
    path: 'family',
    canActivate: [signedInGuard],
    loadComponent: shell,
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('../features/family/children.page').then((m) => m.ChildrenPage),
      },
      accountRoute,
      notificationsRoute,
      complaintsRoute('family'),
      complaintRoute,
      {
        path: ':id',
        loadComponent: () =>
          import('../features/family/child.page').then((m) => m.ChildOverviewPage),
      },
      {
        path: ':id/week/:from',
        loadComponent: () =>
          import('../features/family/child-week.page').then((m) => m.ChildWeekPage),
      },
    ],
  },
  {
    path: 't/:slug',
    canActivate: [signedInGuard],
    children: [
      { path: 'c/:courseId', loadComponent: held },
      { path: 'b/:bookId', loadComponent: held },
      {
        path: 'b/:bookId/read',
        data: secret,
        loadComponent: () => import('../features/reader/reader.page').then((m) => m.ReaderPage),
      },
      {
        path: 'c/:courseId/l/:lessonId',
        data: secret,
        loadComponent: () => import('../features/learn/lesson.page').then((m) => m.LessonPage),
      },
      {
        path: 'c/:courseId/e/:examId',
        loadComponent: () => import('../features/take/exam.page').then((m) => m.StudentExamPage),
      },
      {
        path: 'c/:courseId/e/:examId/a/:attemptId',
        data: secret,
        loadComponent: () => import('../features/take/attempt.page').then((m) => m.AttemptPage),
      },
      {
        path: 'c/:courseId/e/:examId/r/:attemptId',
        data: secret,
        loadComponent: () => import('../features/take/result.page').then((m) => m.ResultPage),
      },
      {
        path: 'c/:courseId/h/:assignmentId',
        loadComponent: () =>
          import('../features/take/assignment.page').then((m) => m.StudentAssignmentPage),
      },
      {
        path: 'c/:courseId/live/:liveId',
        data: live,
        loadComponent: () =>
          import('../features/live/student-live.page').then((m) => m.StudentLivePage),
      },
      {
        path: 'g/:groupId',
        data: live,
        loadComponent: () =>
          import('../features/live/student-group-live.page').then((m) => m.StudentGroupLivePage),
      },
      { path: '**', component: NotInAppPage },
    ],
  },
  { path: 'website-only', canActivate: [signedInGuard], component: WebsiteOnlyPage },
  { path: '**', component: NotInAppPage },
];
