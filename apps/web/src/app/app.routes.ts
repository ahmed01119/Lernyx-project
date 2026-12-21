import { isDevMode } from '@angular/core';
import { type Routes } from '@angular/router';
import {
  adminGuard,
  adminVerifyGuard,
  permissionGuard,
  publicHomeGuard,
  signedInGuard,
  signedOutGuard,
  workspaceGuard,
} from './core/auth/guards';
import { NotFoundPage } from './features/misc/not-found.page';

const accountRoute = {
  path: 'account',
  loadComponent: () => import('./features/account/account.page').then((m) => m.AccountPage),
};

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    canActivate: [publicHomeGuard],
    loadComponent: () => import('./features/landing/landing.page').then((m) => m.LandingPage),
  },
  {
    path: 'auth',
    loadComponent: () => import('./layout/auth-layout').then((m) => m.AuthLayout),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'login' },
      {
        path: 'login',
        canActivate: [signedOutGuard],
        loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage),
      },
      {
        path: 'register',
        canActivate: [signedOutGuard],
        loadComponent: () => import('./features/auth/register.page').then((m) => m.RegisterPage),
      },
      {
        path: 'verify',
        loadComponent: () => import('./features/auth/verify.page').then((m) => m.VerifyPage),
      },
      {
        path: 'forgot',
        canActivate: [signedOutGuard],
        loadComponent: () => import('./features/auth/forgot.page').then((m) => m.ForgotPage),
      },
      {
        path: 'reset',
        loadComponent: () => import('./features/auth/reset.page').then((m) => m.ResetPage),
      },
    ],
  },
  // Public teacher and course pages (M1.4b), for anyone; rendered on the server.
  {
    path: 't/:slug',
    loadComponent: () => import('./features/public/teacher.page').then((m) => m.TeacherPage),
  },
  {
    path: 't/:slug/c/:courseId',
    loadComponent: () => import('./features/public/course.page').then((m) => m.PublicCoursePage),
  },
  // A book's public page (M1.6b); its free sample opens without signing in.
  {
    path: 't/:slug/b/:bookId',
    loadComponent: () => import('./features/public/book.page').then((m) => m.PublicBookPage),
  },
  // Watching a lesson (M1.5a): signed in, even for free lessons.
  {
    path: 't/:slug/c/:courseId/l/:lessonId',
    canActivate: [signedInGuard],
    loadComponent: () => import('./features/learn/lesson.page').then((m) => m.LessonPage),
  },
  // The address on printed cards (M2.2b); `?code=` goes along.
  { path: 'redeem', pathMatch: 'full', redirectTo: 'learn/redeem' },
  // Student area.
  {
    path: 'learn',
    canActivate: [signedInGuard],
    loadComponent: () => import('./layout/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('./features/home/home.pages').then((m) => m.StudentHomePage),
      },
      {
        path: 'redeem',
        loadComponent: () => import('./features/redeem/redeem.page').then((m) => m.RedeemPage),
      },
      accountRoute,
    ],
  },
  // A teacher whose workspace is not active yet.
  {
    path: 'teacher',
    canActivate: [signedInGuard],
    loadComponent: () => import('./layout/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./features/teacher/teacher-application.page').then(
            (m) => m.TeacherApplicationPage,
          ),
      },
      accountRoute,
    ],
  },
  // Workspace console (teacher, center, assistants).
  {
    path: 'w/:slug',
    canActivate: [signedInGuard, workspaceGuard],
    loadComponent: () => import('./layout/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('./features/home/home.pages').then((m) => m.WorkspaceHomePage),
      },
      {
        path: 'courses',
        canActivate: [permissionGuard('content.course.view')],
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () =>
              import('./features/courses/courses.page').then((m) => m.CoursesPage),
          },
          {
            path: 'new',
            canActivate: [permissionGuard('content.course.create')],
            loadComponent: () =>
              import('./features/courses/course-new.page').then((m) => m.CourseNewPage),
          },
          {
            path: ':courseId',
            loadComponent: () =>
              import('./features/courses/course-editor.page').then((m) => m.CourseEditorPage),
          },
        ],
      },
      {
        path: 'books',
        canActivate: [permissionGuard('content.book.view')],
        children: [
          {
            path: '',
            loadComponent: () => import('./features/books/books.page').then((m) => m.BooksPage),
          },
          {
            path: 'new',
            canActivate: [permissionGuard('content.book.manage')],
            loadComponent: () =>
              import('./features/books/book-new.page').then((m) => m.BookNewPage),
          },
          {
            path: ':bookId',
            loadComponent: () =>
              import('./features/books/book-editor.page').then((m) => m.BookEditorPage),
          },
        ],
      },
      // Students and their access (M2.1b).
      {
        path: 'students',
        canActivate: [permissionGuard('students.view')],
        loadComponent: () =>
          import('./features/students/students.page').then((m) => m.StudentsPage),
      },
      // Prepaid access codes (M2.2a).
      {
        path: 'codes',
        canActivate: [permissionGuard('commerce.code.view')],
        children: [
          {
            path: '',
            loadComponent: () => import('./features/codes/codes.page').then((m) => m.CodesPage),
          },
          {
            path: ':batchId',
            loadComponent: () =>
              import('./features/codes/code-batch.page').then((m) => m.CodeBatchPage),
          },
        ],
      },
      {
        path: 'public-page',
        canActivate: [permissionGuard('workspace.public_page.edit')],
        loadComponent: () =>
          import('./features/public-page/public-page-settings.page').then(
            (m) => m.PublicPageSettingsPage,
          ),
      },
      {
        path: 'settings',
        canActivate: [permissionGuard('workspace.settings.view')],
        loadComponent: () =>
          import('./features/workspace-settings/settings.page').then(
            (m) => m.WorkspaceSettingsPage,
          ),
      },
      accountRoute,
    ],
  },
  // Super Admin (section 10.7). The code page comes first: `admin` would otherwise claim it.
  {
    path: 'admin/verify',
    canActivate: [signedInGuard, adminVerifyGuard],
    loadComponent: () => import('./layout/auth-layout').then((m) => m.AuthLayout),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/admin/admin-verify.page').then((m) => m.AdminVerifyPage),
      },
    ],
  },
  {
    path: 'admin',
    canActivate: [signedInGuard, adminGuard],
    loadComponent: () => import('./layout/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./features/admin/admin-dashboard.page').then((m) => m.AdminDashboardPage),
      },
      {
        path: 'workspaces',
        loadComponent: () =>
          import('./features/admin/admin-workspaces.page').then((m) => m.AdminWorkspacesPage),
      },
      {
        path: 'workspaces/:id',
        loadComponent: () =>
          import('./features/admin/admin-workspace.page').then((m) => m.AdminWorkspacePage),
      },
      {
        path: 'plans',
        loadComponent: () =>
          import('./features/admin/admin-plans.page').then((m) => m.AdminPlansPage),
      },
      {
        path: 'taxonomy',
        loadComponent: () =>
          import('./features/admin/admin-taxonomy.page').then((m) => m.AdminTaxonomyPage),
      },
      {
        path: 'audit',
        loadComponent: () =>
          import('./features/admin/admin-audit.page').then((m) => m.AdminAuditPage),
      },
      accountRoute,
    ],
  },
  { path: 'not-found', component: NotFoundPage },
  ...(isDevMode()
    ? [
        {
          path: 'dev/ui',
          loadComponent: () => import('./features/dev/ui-check.page').then((m) => m.UiCheckPage),
        },
      ]
    : []),
  { path: '**', component: NotFoundPage },
];
