import { RenderMode, type ServerRoute } from '@angular/ssr';

// Rendering per route (D48): public pages are rendered on the server; everything behind login renders in the browser.
// Public routes (landing, teacher pages, course pages) are added above the catch-all as they are built.
export const serverRoutes: ServerRoute[] = [
  { path: '', renderMode: RenderMode.Server },
  { path: '**', renderMode: RenderMode.Client },
];
