import { inject, isDevMode } from '@angular/core';
import { type Routes } from '@angular/router';
import { OPERATOR } from './core/operator';
import { centerAddress } from './features/public/center-address';
import {
  adminGuard,
  adminVerifyGuard,
  endedPlatform,
  offPlatform,
  onCenterPlatform,
  onPlatform,
  permissionGuard,
  platformSlug,
  platformTeacher,
  publicHomeGuard,
  signedInGuard,
  signedOutGuard,
  unknownPlatform,
  workspaceGuard,
} from './core/auth/guards';
import { NotFoundPage } from './features/misc/not-found.page';
import { keepReferral } from './features/referrals/kept-referral';

const accountRoute = {
  path: 'account',
  loadComponent: () => import('./features/account/account.page').then((m) => m.AccountPage),
};

/** Every notification (M4.2), in each signed-in area beside the account page. */
const notificationsRoute = {
  path: 'notifications',
  loadComponent: () =>
    import('./features/notifications/notifications.page').then((m) => m.NotificationsPage),
};

export const routes: Routes = [
  // A teacher's own platform (M2.5b): an address nobody holds shows "not found" everywhere.
  { path: '**', canMatch: [unknownPlatform], component: NotFoundPage },
  // A stopped platform, or one no longer in the plan: one page that sends its students to Lernova.
  {
    path: '**',
    canMatch: [endedPlatform],
    loadComponent: () =>
      import('./features/misc/platform-ended.page').then((m) => m.PlatformEndedPage),
  },
  // On a platform the home page is the teacher's page, for everyone.
  {
    path: '',
    pathMatch: 'full',
    canMatch: [onCenterPlatform],
    resolve: { slug: platformSlug },
    loadComponent: () => import('./features/public/center.page').then((m) => m.CenterPage),
  },
  {
    path: '',
    pathMatch: 'full',
    canMatch: [onPlatform],
    resolve: { slug: platformSlug },
    loadComponent: () => import('./features/public/teacher.page').then((m) => m.TeacherPage),
  },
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
  // Finding courses, books and teachers across the platform (M9.3), for anyone.
  {
    path: 'explore',
    canMatch: [offPlatform],
    loadComponent: () => import('./features/public/explore.page').then((m) => m.ExplorePage),
  },
  // How to delete an account without the app (M11.2), for anyone.
  {
    path: 'delete-account',
    loadComponent: () =>
      import('./features/misc/delete-account.page').then((m) => m.DeleteAccountPage),
  },
  // The terms and the privacy policy (M11.6), once Lernova's operator is named on the server.
  ...(['privacy', 'terms'] as const).map((document) => ({
    path: document,
    data: { document },
    canMatch: [() => inject(OPERATOR) !== null],
    loadComponent: () => import('./features/legal/legal.page').then((m) => m.LegalPage),
  })),
  // Public teacher and course pages (M1.4b), for anyone; rendered on the server.
  {
    path: 't/:slug',
    canActivate: [keepReferral, platformTeacher, centerAddress],
    loadComponent: () => import('./features/public/teacher.page').then((m) => m.TeacherPage),
  },
  // A center's page (M5.4a), and one of its teachers inside it.
  {
    path: 'c/:slug',
    canActivate: [keepReferral, platformTeacher],
    loadComponent: () => import('./features/public/center.page').then((m) => m.CenterPage),
  },
  {
    path: 'c/:slug/teachers/:teacherId',
    canActivate: [keepReferral, platformTeacher],
    loadComponent: () => import('./features/public/center.page').then((m) => m.CenterPage),
  },
  {
    path: 't/:slug/c/:courseId',
    canActivate: [keepReferral, platformTeacher],
    loadComponent: () => import('./features/public/course.page').then((m) => m.PublicCoursePage),
  },
  // A book's public page (M1.6b); its free sample opens without signing in.
  {
    path: 't/:slug/b/:bookId',
    canActivate: [keepReferral, platformTeacher],
    loadComponent: () => import('./features/public/book.page').then((m) => m.PublicBookPage),
  },
  // A bundle's public page (M8.2).
  {
    path: 't/:slug/p/:bundleId',
    canActivate: [keepReferral, platformTeacher],
    loadComponent: () => import('./features/public/bundle.page').then((m) => m.PublicBundlePage),
  },
  // Reading a held book, and its free sample for anyone (M2.4b).
  {
    path: 't/:slug/b/:bookId/read',
    canActivate: [platformTeacher, signedInGuard],
    loadComponent: () => import('./features/reader/reader.page').then((m) => m.ReaderPage),
  },
  {
    path: 't/:slug/b/:bookId/sample',
    canActivate: [platformTeacher],
    data: { mode: 'sample' },
    loadComponent: () => import('./features/reader/reader.page').then((m) => m.ReaderPage),
  },
  // Watching a lesson (M1.5a): signed in, even for free lessons.
  {
    path: 't/:slug/c/:courseId/l/:lessonId',
    canActivate: [platformTeacher, signedInGuard],
    loadComponent: () => import('./features/learn/lesson.page').then((m) => m.LessonPage),
  },
  // Taking an exam (M3.2): its page, an attempt, and a result.
  {
    path: 't/:slug/c/:courseId/e/:examId',
    canActivate: [platformTeacher, signedInGuard],
    loadComponent: () => import('./features/take/exam.page').then((m) => m.StudentExamPage),
  },
  {
    path: 't/:slug/c/:courseId/e/:examId/a/:attemptId',
    canActivate: [platformTeacher, signedInGuard],
    loadComponent: () => import('./features/take/attempt.page').then((m) => m.AttemptPage),
  },
  {
    path: 't/:slug/c/:courseId/e/:examId/r/:attemptId',
    canActivate: [platformTeacher, signedInGuard],
    loadComponent: () => import('./features/take/result.page').then((m) => m.ResultPage),
  },
  // An assignment (M3.5a): what to do, and the student's hand-in.
  {
    path: 't/:slug/c/:courseId/h/:assignmentId',
    canActivate: [platformTeacher, signedInGuard],
    loadComponent: () =>
      import('./features/take/assignment.page').then((m) => m.StudentAssignmentPage),
  },
  // A live class (M7.1): its time, the way in, and the room.
  {
    path: 't/:slug/c/:courseId/live/:liveId',
    canActivate: [platformTeacher, signedInGuard],
    loadComponent: () => import('./features/live/student-live.page').then((m) => m.StudentLivePage),
  },
  // A center group's online room (M7.4): the session open now, or the next one.
  {
    path: 't/:slug/g/:groupId',
    canActivate: [platformTeacher, signedInGuard],
    loadComponent: () =>
      import('./features/live/student-group-live.page').then((m) => m.StudentGroupLivePage),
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
        path: 'library',
        loadComponent: () => import('./features/library/library.page').then((m) => m.LibraryPage),
      },
      // "My results" (M3.3b): marks with every teacher.
      {
        path: 'results',
        loadComponent: () => import('./features/take/my-results.page').then((m) => m.MyResultsPage),
      },
      // Help requests (M4.3): the student's own, with every teacher.
      {
        path: 'help',
        loadComponent: () => import('./features/help/my-help.page').then((m) => m.MyHelpPage),
      },
      {
        path: 'help/:id',
        data: { side: 'student' },
        loadComponent: () =>
          import('./features/help/help-request.page').then((m) => m.HelpRequestPage),
      },
      // Complaints (M6.4): the student's own, to every teacher and center.
      {
        path: 'complaints',
        data: { area: 'learn' },
        loadComponent: () =>
          import('./features/complaints/my-complaints.page').then((m) => m.MyComplaintsPage),
      },
      {
        path: 'complaints/:id',
        data: { side: 'sender' },
        loadComponent: () =>
          import('./features/complaints/complaint.page').then((m) => m.ComplaintPage),
      },
      {
        path: 'redeem',
        loadComponent: () => import('./features/redeem/redeem.page').then((m) => m.RedeemPage),
      },
      // Paying by transfer (M2.3); `kind` is `c`, `b` or `p`, as in public addresses.
      {
        path: 'pay/:slug/:kind/:targetId',
        canActivate: [platformTeacher],
        loadComponent: () =>
          import('./features/payments/checkout.page').then((m) => m.CheckoutPage),
      },
      {
        path: 'payments',
        loadComponent: () =>
          import('./features/payments/my-payments.page').then((m) => m.MyPaymentsPage),
      },
      // Inviting friends (M8.5).
      {
        path: 'invites',
        loadComponent: () => import('./features/referrals/invites.page').then((m) => m.InvitesPage),
      },
      accountRoute,
      notificationsRoute,
    ],
  },
  // A teacher whose workspace is not active yet.
  {
    path: 'teacher',
    canMatch: [offPlatform],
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
      notificationsRoute,
    ],
  },
  // A center's application (M5.1): the same page, with the center's fields.
  {
    path: 'center',
    canMatch: [offPlatform],
    canActivate: [signedInGuard],
    loadComponent: () => import('./layout/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        data: { kind: 'CENTER' },
        loadComponent: () =>
          import('./features/teacher/teacher-application.page').then(
            (m) => m.TeacherApplicationPage,
          ),
      },
      accountRoute,
      notificationsRoute,
    ],
  },
  // Parents (M6.1): the children they follow. On Lernova only, as children learn with many teachers.
  {
    path: 'family',
    canMatch: [offPlatform],
    canActivate: [signedInGuard],
    loadComponent: () => import('./layout/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('./features/family/children.page').then((m) => m.ChildrenPage),
      },
      accountRoute,
      notificationsRoute,
      {
        path: 'complaints',
        data: { area: 'family' },
        loadComponent: () =>
          import('./features/complaints/my-complaints.page').then((m) => m.MyComplaintsPage),
      },
      {
        path: 'complaints/:id',
        data: { side: 'sender' },
        loadComponent: () =>
          import('./features/complaints/complaint.page').then((m) => m.ComplaintPage),
      },
      // Gifts a parent pays for (M8.4).
      {
        path: 'pay/:slug/:kind/:targetId',
        loadComponent: () =>
          import('./features/payments/checkout.page').then((m) => m.CheckoutPage),
      },
      {
        path: 'payments',
        data: { area: 'family' },
        loadComponent: () =>
          import('./features/payments/my-payments.page').then((m) => m.MyPaymentsPage),
      },
      {
        path: ':id',
        loadComponent: () =>
          import('./features/family/child.page').then((m) => m.ChildOverviewPage),
      },
      {
        path: ':id/week/:from',
        loadComponent: () =>
          import('./features/family/child-week.page').then((m) => m.ChildWeekPage),
      },
    ],
  },
  // Invitations to join a team (M4.1): the address the invitation email links to.
  {
    path: 'invitations',
    canMatch: [offPlatform],
    canActivate: [signedInGuard],
    loadComponent: () => import('./layout/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./features/team/invitations.page').then((m) => m.InvitationsPage),
      },
      accountRoute,
      notificationsRoute,
    ],
  },
  // Workspace console (teacher, center, assistants).
  {
    path: 'w/:slug',
    canMatch: [offPlatform],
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
          {
            path: ':courseId/exams/:examId',
            loadComponent: () =>
              import('./features/exams/exam-editor.page').then((m) => m.ExamEditorPage),
          },
          {
            path: ':courseId/assignments/:assignmentId',
            loadComponent: () =>
              import('./features/assignments/assignment-editor.page').then(
                (m) => m.AssignmentEditorPage,
              ),
          },
          {
            path: ':courseId/live/:liveId',
            loadComponent: () =>
              import('./features/live/live-class.page').then((m) => m.LiveClassPage),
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
      // A center's branches and rooms (M5.1); the API answers CENTER_ONLY elsewhere.
      {
        path: 'branches',
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () =>
              import('./features/centers/branches.page').then((m) => m.BranchesPage),
          },
          {
            path: ':branchId',
            loadComponent: () => import('./features/centers/branch.page').then((m) => m.BranchPage),
          },
          // The branch's door, where the desk checks students in (M5.6b).
          {
            path: ':branchId/door',
            loadComponent: () => import('./features/centers/door.page').then((m) => m.DoorPage),
          },
        ],
      },
      // A center's groups and weekly timetable (M5.3); members without centers.group.view_all
      // see the groups they teach.
      {
        path: 'groups',
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () => import('./features/centers/groups.page').then((m) => m.GroupsPage),
          },
          {
            path: ':groupId',
            loadComponent: () => import('./features/centers/group.page').then((m) => m.GroupPage),
          },
          // A session's attendance (M5.6a).
          {
            path: ':groupId/sessions/:sessionId/roll',
            loadComponent: () =>
              import('./features/centers/session-roll.page').then((m) => m.SessionRollPage),
          },
          // A session given online (M7.4).
          {
            path: ':groupId/sessions/:sessionId',
            loadComponent: () =>
              import('./features/live/group-class.page').then((m) => m.GroupClassPage),
          },
        ],
      },
      {
        path: 'timetable',
        loadComponent: () =>
          import('./features/centers/timetable.page').then((m) => m.TimetablePage),
      },
      // A student's statement and the desk's receipts (M5.8).
      {
        path: 'center-students/:studentId',
        loadComponent: () =>
          import('./features/centers/student-account.page').then((m) => m.StudentAccountPage),
      },
      // Booking requests from the center's page, for the desk (M5.5d).
      {
        path: 'bookings',
        canActivate: [permissionGuard('centers.student.register')],
        loadComponent: () => import('./features/centers/bookings.page').then((m) => m.BookingsPage),
      },
      // A center's teachers (M5.2).
      {
        path: 'teachers',
        canActivate: [permissionGuard('centers.teacher.manage')],
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () =>
              import('./features/centers/teachers.page').then((m) => m.TeachersPage),
          },
          {
            path: ':memberId',
            loadComponent: () =>
              import('./features/centers/teacher.page').then((m) => m.TeacherPage),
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
      // The student's page (M4.4b).
      {
        path: 'students/:id',
        canActivate: [permissionGuard('students.view')],
        loadComponent: () => import('./features/students/student.page').then((m) => m.StudentPage),
      },
      // Prepaid access codes (M2.2a).
      // Marking written answers (M3.3a) and hand-ins (M3.5a).
      {
        path: 'grading',
        canActivate: [permissionGuard('assessment.grade')],
        loadComponent: () => import('./features/grading/grading.page').then((m) => m.MarkingPage),
      },
      // The question bank (M9.1).
      {
        path: 'questions',
        canActivate: [permissionGuard('assessment.question.manage')],
        loadComponent: () => import('./features/bank/bank.page').then((m) => m.QuestionBankPage),
      },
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
      // Discount coupons (M8.1).
      {
        path: 'coupons',
        canActivate: [permissionGuard('commerce.coupon.manage')],
        loadComponent: () => import('./features/coupons/coupons.page').then((m) => m.CouponsPage),
      },
      // Inviting friends (M8.5): its settings and who brought whom.
      {
        path: 'coupons/referrals',
        canActivate: [permissionGuard('commerce.coupon.manage')],
        loadComponent: () =>
          import('./features/referrals/referrals.page').then((m) => m.ReferralsPage),
      },
      // Bundles (M8.2).
      {
        path: 'bundles',
        canActivate: [permissionGuard('commerce.product.manage')],
        loadComponent: () => import('./features/bundles/bundles.page').then((m) => m.BundlesPage),
      },
      // Prices paid in installments (M8.3).
      {
        path: 'installments',
        canActivate: [permissionGuard('commerce.receipt.view')],
        loadComponent: () =>
          import('./features/installments/installments.page').then((m) => m.InstallmentsPage),
      },
      // Gifts paid by transfer (M8.4).
      {
        path: 'gifts',
        canActivate: [permissionGuard('commerce.receipt.view')],
        loadComponent: () => import('./features/gifts/gifts.page').then((m) => m.GiftsPage),
      },
      // Transfer receipts (M2.3). The accounts come first: `:receiptId` would otherwise claim them.
      {
        path: 'receipts',
        canActivate: [permissionGuard('commerce.receipt.view')],
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () =>
              import('./features/receipts/receipts.page').then((m) => m.ReceiptsPage),
          },
          {
            path: 'accounts',
            canActivate: [permissionGuard('commerce.transfer_account.manage')],
            loadComponent: () =>
              import('./features/receipts/transfer-accounts.page').then(
                (m) => m.TransferAccountsPage,
              ),
          },
          {
            path: ':receiptId',
            loadComponent: () =>
              import('./features/receipts/receipt.page').then((m) => m.ReceiptPage),
          },
        ],
      },
      // Course ratings (M2.4c).
      {
        path: 'reviews',
        canActivate: [permissionGuard('reviews.reply')],
        loadComponent: () => import('./features/reviews/reviews.page').then((m) => m.ReviewsPage),
      },
      // The teacher's own platform (M2.5a): the owner's alone.
      {
        path: 'public-page/platform',
        canActivate: [permissionGuard('workspace.own_platform.manage')],
        loadComponent: () =>
          import('./features/own-platform/own-platform.page').then((m) => m.OwnPlatformPage),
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
        path: 'help',
        canActivate: [permissionGuard('support.ticket.view')],
        loadComponent: () => import('./features/help/help-desk.page').then((m) => m.HelpDeskPage),
      },
      {
        path: 'help/replies',
        canActivate: [permissionGuard('support.ticket.view')],
        loadComponent: () =>
          import('./features/help/saved-replies.page').then((m) => m.SavedRepliesPage),
      },
      // Common questions (M10.1).
      {
        path: 'help/faqs',
        canActivate: [permissionGuard('support.ticket.assign')],
        loadComponent: () => import('./features/help/faqs.page').then((m) => m.FaqsPage),
      },
      // Students' conversations with the assistant (M10.4b).
      {
        path: 'help/assistant',
        canActivate: [permissionGuard('support.ticket.reply')],
        loadComponent: () =>
          import('./features/assistant/conversations.page').then(
            (m) => m.AssistantConversationsPage,
          ),
      },
      {
        path: 'help/assistant/:id',
        canActivate: [permissionGuard('support.ticket.reply')],
        loadComponent: () =>
          import('./features/assistant/conversation.page').then((m) => m.AssistantConversationPage),
      },
      {
        path: 'help/:id',
        canActivate: [permissionGuard('support.ticket.view')],
        data: { side: 'team' },
        loadComponent: () =>
          import('./features/help/help-request.page').then((m) => m.HelpRequestPage),
      },
      // Complaints received (M6.4).
      {
        path: 'complaints',
        canActivate: [permissionGuard('support.complaint.manage')],
        data: { side: 'team' },
        loadComponent: () =>
          import('./features/complaints/complaint-desk.page').then((m) => m.ComplaintDeskPage),
      },
      {
        path: 'complaints/:id',
        canActivate: [permissionGuard('support.complaint.manage')],
        data: { side: 'team' },
        loadComponent: () =>
          import('./features/complaints/complaint.page').then((m) => m.ComplaintPage),
      },
      {
        path: 'followup',
        canActivate: [permissionGuard('learning.alert.view')],
        loadComponent: () =>
          import('./features/followup/followup.page').then((m) => m.FollowupPage),
      },
      // The teacher's reports (M4.5a).
      {
        path: 'reports',
        canActivate: [permissionGuard('reports.view')],
        loadComponent: () => import('./features/reports/reports.page').then((m) => m.ReportsPage),
      },
      {
        path: 'followup/rules',
        canActivate: [permissionGuard('learning.alert.manage')],
        loadComponent: () =>
          import('./features/followup/alert-rules.page').then((m) => m.AlertRulesPage),
      },
      {
        path: 'team',
        canActivate: [permissionGuard('members.view')],
        loadComponent: () => import('./features/team/team.page').then((m) => m.TeamPage),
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
      notificationsRoute,
    ],
  },
  // Super Admin (section 10.7). The code page comes first: `admin` would otherwise claim it.
  {
    path: 'admin/verify',
    canMatch: [offPlatform],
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
    canMatch: [offPlatform],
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
        path: 'reviews',
        loadComponent: () =>
          import('./features/admin/admin-reviews.page').then((m) => m.AdminReviewsPage),
      },
      // Complaints taken to Lernova (M6.4b).
      {
        path: 'complaints',
        data: { side: 'platform' },
        loadComponent: () =>
          import('./features/complaints/complaint-desk.page').then((m) => m.ComplaintDeskPage),
      },
      {
        path: 'complaints/:id',
        data: { side: 'platform' },
        loadComponent: () =>
          import('./features/complaints/complaint.page').then((m) => m.ComplaintPage),
      },
      // Conversations with the assistant closed for a student's safety (D123).
      {
        path: 'safety',
        loadComponent: () =>
          import('./features/safety/safety-cases.page').then((m) => m.SafetyCasesPage),
      },
      {
        path: 'safety/:id',
        loadComponent: () =>
          import('./features/safety/safety-case.page').then((m) => m.SafetyCasePage),
      },
      {
        path: 'platforms',
        loadComponent: () =>
          import('./features/admin/admin-platforms.page').then((m) => m.AdminPlatformsPage),
      },
      {
        path: 'devices',
        loadComponent: () =>
          import('./features/admin/admin-devices.page').then((m) => m.AdminDevicesPage),
      },
      {
        path: 'reports',
        loadComponent: () =>
          import('./features/admin/admin-reports.page').then((m) => m.AdminReportsPage),
      },
      {
        path: 'audit',
        loadComponent: () =>
          import('./features/admin/admin-audit.page').then((m) => m.AdminAuditPage),
      },
      accountRoute,
      notificationsRoute,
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
