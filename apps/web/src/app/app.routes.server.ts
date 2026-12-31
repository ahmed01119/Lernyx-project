import { RenderMode, type ServerRoute } from '@angular/ssr';

// Rendering per route (D48): public pages are rendered on the server; everything behind login
// renders in the browser. Public routes (landing, teacher pages, course pages) are added above the
// catch-all as they are built.
export const serverRoutes: ServerRoute[] = [
  // The home page is rendered per request: on a teacher's own platform (M2.5b) it is that
  // teacher's page, chosen by the host name, so one file made at build time cannot serve it.
  { path: '', renderMode: RenderMode.Server },
  // Courses, books and teachers across the platform (M9.3).
  { path: 'explore', renderMode: RenderMode.Server },
  // How to delete an account (M11.2).
  { path: 'delete-account', renderMode: RenderMode.Server },
  // The terms and the privacy policy (M11.6).
  { path: 'privacy', renderMode: RenderMode.Server },
  { path: 'terms', renderMode: RenderMode.Server },
  // Teacher and course pages (M1.4b): rendered per request, with their own title and preview.
  // Watching a lesson (M1.5a) needs the session, so it renders in the browser.
  { path: 't/:slug/c/:courseId/l/:lessonId', renderMode: RenderMode.Client },
  // Exams (M3.2): the student's attempts need the session too.
  { path: 't/:slug/c/:courseId/e/**', renderMode: RenderMode.Client },
  // Assignments (M3.5a): the hand-in is the student's own.
  { path: 't/:slug/c/:courseId/h/:assignmentId', renderMode: RenderMode.Client },
  // Live classes (M7.1) use the camera and microphone of the browser.
  { path: 't/:slug/c/:courseId/live/:liveId', renderMode: RenderMode.Client },
  // A center group's online room (M7.4), for its signed-in students.
  { path: 't/:slug/g/:groupId', renderMode: RenderMode.Client },
  // The book reader (M2.4b) draws pages in the browser.
  { path: 't/:slug/b/:bookId/read', renderMode: RenderMode.Client },
  { path: 't/:slug/b/:bookId/sample', renderMode: RenderMode.Client },
  { path: 't/**', renderMode: RenderMode.Server },
  // A center's page and its teachers (M5.4a).
  { path: 'c/**', renderMode: RenderMode.Server },
  { path: '**', renderMode: RenderMode.Client },
];
