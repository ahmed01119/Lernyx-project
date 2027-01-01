// The walk itself (M11.5): runs inside the app of a test build, signs a student in and opens each
// kind of page as they would. host.mjs, beside the simulator, gives it the accounts, takes the
// pictures and lets the student speak in the class.
(() => {
  const HOST = 'http://localhost:3099';
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const ask = (path, body) =>
    fetch(HOST + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) });
  const say = (line, ok = true) => ask('/say', { line, ok });
  const errors = [];
  const consoleError = console.error;
  /** Not faults by themselves, told only beside one: LiveKit says there why it did not connect. */
  const warnings = [];
  const consoleWarn = console.warn;
  console.warn = (...args) => {
    warnings.push(args.map((a) => a?.message ?? String(a)).join(' '));
    consoleWarn(...args);
  };
  console.error = (...args) => {
    errors.push(args.map((a) => a?.stack ?? a?.message ?? String(a)).join(' '));
    consoleError(...args);
  };
  addEventListener('error', (e) => errors.push(e.message));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason?.message ?? e.reason)));

  const find = (selector, words = '') =>
    [...document.querySelectorAll(selector)].find(
      (e) =>
        e.getClientRects().length > 0 &&
        !e.disabled &&
        `${e.innerText ?? ''} ${e.getAttribute('aria-label') ?? ''}`.includes(words),
    );
  async function until(what, get, seconds = 15) {
    for (const end = Date.now() + seconds * 1000; ;) {
      // Looked at once more after the time is up: a busy Mac may have slept through the end.
      const late = Date.now() > end;
      const found = get();
      if (found) return found;
      if (late) break;
      await wait(200);
    }
    throw new Error(`Waited ${seconds} s for ${what} at ${location.pathname}`);
  }
  const press = async (words, selector = 'button,a') =>
    (await until(`"${words}"`, () => find(selector, words))).click();
  const type = async (selector, text) => {
    const field = await until(selector, () => find(selector));
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  /** Nothing is loading any more. */
  const settled = async () => {
    let quiet = 0;
    await until('the page to load', () => {
      quiet = document.querySelector('app-skeleton-rows') ? 0 : quiet + 1;
      return quiet > 6;
    });
  };
  const open = async (path) => {
    history.pushState(null, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
    await wait(700);
    await settled();
    if (location.pathname !== path) throw new Error(`${path} led to ${location.pathname}`);
  };
  const shot = (name) => ask(`/shot/${name}`, {});

  let failed = false;
  /** One part of the walk; the next goes on when it fails. */
  async function part(name, run) {
    errors.length = 0;
    warnings.length = 0;
    try {
      const note = await run();
      await shot(name);
      const wrong = errors.length ? ` · errors: ${errors.join(' | ').slice(0, 600)}` : '';
      if (wrong) failed = true;
      await say(`${name}${note ? `: ${note}` : ''}${wrong}`, !wrong);
    } catch (e) {
      failed = true;
      await shot(`${name}-failed`);
      const page = document.body.innerText.replace(/\s+/g, ' ').slice(0, 300);
      const said = [...errors, ...warnings.slice(-6)].join(' | ').slice(0, 1500);
      await say(`${name}: ${e.message} · page: ${page} · console: ${said}`, false);
    }
  }
  const moves = async (video) => {
    // A simulator may take seconds to begin; from then on it must keep pace.
    await until('the video', () => video().videoWidth > 0 && video().currentTime > 0.2, 40);
    const from = video().currentTime;
    await wait(3000);
    const played = video().currentTime - from;
    if (played < 1.5) throw new Error(`The video moved ${played.toFixed(1)} s in 3 s`);
    return `${video().videoWidth}x${video().videoHeight}`;
  };

  // Asks the phone itself (PhoneScreenPlugin).
  const awake = async () => (await window.Capacitor.Plugins.PhoneScreen.state()).awake;

  async function first(plan) {
    const course = `/t/${plan.slug}/c/${plan.course}`;
    await part('sign-in', async () => {
      await type('input[autocomplete=username]', plan.student);
      await type('input[type=password]', plan.password);
      (await until('the button', () => find('button[type=submit]'))).click();
      const pressed = Date.now();
      await until('the code page', () => location.pathname === '/auth/verify');
      const took = ((Date.now() - pressed) / 1000).toFixed(1);
      await wait(1000);
      const { code } = await (await ask(`/code?for=${plan.student}`)).json();
      await type('input', code);
      await wait(1500);
      if (location.pathname === '/auth/verify') find('button[type=submit]')?.click();
      await until('the first page', () => location.pathname === '/learn');
      await settled();
      return `the code page in ${took} s`;
    });
    if (failed) return;
    await part('library', () => open('/learn/library'));
    await part('course', () => open(course));
    await part('lesson', async () => {
      await open(`${course}/l/${plan.lesson}`);
      (await until('the video', () => find('app-video-player button'))).click();
      return moves(() => document.querySelector('app-video-player video'));
    });
    await part('book', async () => {
      await open(`/t/${plan.slug}/b/${plan.book}/read`);
      const page = await until('a page of the book', () =>
        [...document.querySelectorAll('canvas,img')].find((e) => (e.naturalWidth ?? e.width) > 300),
      );
      return `${page.tagName} ${page.naturalWidth ?? page.width}`;
    });
    await part('hand-in', () => open(`${course}/h/${plan.homework}`));
    await part('exam', async () => {
      await open(`${course}/e/${plan.exam}`);
      await press('ابدأ', 'button');
      await until('the question', () => location.pathname.includes('/a/') && find('textarea'));
      await type('textarea', '20');
      await wait(1500);
    });
    await part('class', async () => {
      const taught = await ask('/teach', {});
      if (!taught.ok) throw new Error(`The teacher did not come: ${await taught.text()}`);
      await open(`${course}/live/${plan.live}`);
      await press('ادخل الحصة', 'button');
      const size = await moves(
        () => document.querySelector('app-live-room video') ?? { videoWidth: 0 },
      );
      if (!(await awake())) throw new Error('The screen may go dark');
      return `${size}, the screen stays on`;
    });
    await part('microphone', async () => {
      await press('ارفع يدك', 'button');
      const allowed = await ask('/allow-mic', {});
      if (!allowed.ok) throw new Error(`The teacher could not allow it: ${await allowed.text()}`);
      await press('افتح الميكروفون', 'button');
      await until('the microphone', () => find('button', 'الميكروفون يعمل'));
      const { heard } = await (await ask('/heard')).json();
      if (!heard) throw new Error('The teacher does not hear the student');
    });
    await part('questions', async () => {
      await open('/learn/help');
      if (await awake()) throw new Error('The screen still stays on after the class');
    });
    await part('account', () => open('/learn/account'));
  }

  // The second start: the session was kept in the phone's keychain.
  async function again() {
    await part('still-signed-in', async () => {
      await until('the first page', () => location.pathname === '/learn' && find('h1,h2'), 60);
      await settled();
    });
  }

  addEventListener('load', async () => {
    const plan = await (await ask('/plan')).json();
    await until('the app', () => document.querySelector('app-root')?.innerText?.trim(), 60);
    await wait(2000);
    await (plan.start === 1 ? first(plan) : again());
    await ask('/end', { failed });
  });
})();
