import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, type Routes } from '@angular/router';
import { NATIVE_APP, type NativeApp, type PhoneScreen } from '../core/native/native-app';
import { nativeRoutes } from './native.routes';
import { ScreenGuard } from './screen-guard';

@Component({ template: '' })
class Page {}

const secret = { screen: { secret: true } };
const routes: Routes = [
  { path: '', component: Page },
  { path: 'lesson', component: Page, data: secret },
  { path: 'area', children: [{ path: 'exam', component: Page, data: secret }] },
  { path: 'live', component: Page, data: { screen: { secret: true, awake: true } } },
  { path: 'refused', component: Page, data: secret, canActivate: [() => false] },
];

function guard() {
  const asked: PhoneScreen[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter(routes),
      {
        provide: NATIVE_APP,
        useValue: {
          setScreen: (ask: PhoneScreen) => Promise.resolve(void asked.push(ask)),
        } as unknown as NativeApp,
      },
    ],
  });
  TestBed.inject(ScreenGuard);
  return { asked, router: TestBed.inject(Router) };
}

describe('the screen of the phone', () => {
  it('is secret on the pages that ask for it, wherever they are', async () => {
    const { asked, router } = guard();
    await router.navigateByUrl('/');
    expect(asked).toEqual([]);
    await router.navigateByUrl('/lesson');
    await router.navigateByUrl('/area/exam');
    expect(asked).toEqual([{ secret: true, awake: false }]);
    await router.navigateByUrl('/live');
    await router.navigateByUrl('/');
    expect(asked.slice(1)).toEqual([
      { secret: true, awake: true },
      { secret: false, awake: false },
    ]);
  });

  it('is already secret before such a page is made', async () => {
    const { asked, router } = guard();
    const seen: number[] = [];
    // Resolvers run after the guards and before the page is made.
    router.resetConfig([
      {
        path: 'lesson',
        component: Page,
        data: secret,
        resolve: { x: () => seen.push(asked.length) },
      },
    ]);
    await router.navigateByUrl('/lesson');
    expect(seen).toEqual([1]);
  });

  it('is left as it was by a page that did not open', async () => {
    const { asked, router } = guard();
    await router.navigateByUrl('/lesson');
    await router.navigateByUrl('/refused');
    expect(asked).toEqual([{ secret: true, awake: false }]);
  });

  it('is secret for videos, books, exams and classes in the app', () => {
    const pages = nativeRoutes.find((r) => r.path === 't/:slug')?.children ?? [];
    const kept = pages.filter((r) => r.data?.['screen']?.secret).map((r) => r.path);
    expect(kept).toEqual([
      'b/:bookId/read',
      'c/:courseId/l/:lessonId',
      'c/:courseId/e/:examId/a/:attemptId',
      'c/:courseId/e/:examId/r/:attemptId',
      'c/:courseId/live/:liveId',
      'g/:groupId',
    ]);
  });
});
