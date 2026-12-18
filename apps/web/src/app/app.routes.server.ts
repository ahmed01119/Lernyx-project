import { RenderMode, type ServerRoute } from '@angular/ssr';

// Rendering per route (D48): public pages are rendered on the server; everything behind login
// renders in the browser. Public routes (landing, teacher pages, course pages) are added above the
// catch-all as they are built. The landing page is prerendered at build time.
export const serverRoutes: ServerRoute[] = [
  { path: '', renderMode: RenderMode.Prerender },
  // Teacher and course pages (M1.4b): rendered per request, with their own title and preview.
  { path: 't/**', renderMode: RenderMode.Server },
  { path: '**', renderMode: RenderMode.Client },
];
