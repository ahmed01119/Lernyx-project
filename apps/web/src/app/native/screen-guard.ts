import { inject, Injectable } from '@angular/core';
import {
  type ActivatedRouteSnapshot,
  GuardsCheckEnd,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  Router,
} from '@angular/router';
import { NATIVE_APP, type PhoneScreen } from '../core/native/native-app';

/** Put in a route's `data` for a page that asks something of the screen. */
export interface ScreenData {
  screen: Partial<PhoneScreen>;
}

/**
 * Blocks screenshots on the pages whose route asks for it, and keeps the screen on (M11.4). It is
 * on before such a page is shown, and off only after it is gone.
 */
@Injectable({ providedIn: 'root' })
export class ScreenGuard {
  private readonly native = inject(NATIVE_APP);
  private now: PhoneScreen = { secret: false, awake: false };

  constructor() {
    const router = inject(Router);
    router.events.subscribe((e) => {
      if (e instanceof GuardsCheckEnd) {
        const next = asked(e.state.root);
        this.set({ secret: this.now.secret || next.secret, awake: this.now.awake || next.awake });
      } else if (
        e instanceof NavigationEnd ||
        e instanceof NavigationCancel ||
        e instanceof NavigationError
      ) {
        this.set(asked(router.routerState.snapshot.root));
      }
    });
  }

  private set(ask: PhoneScreen): void {
    if (ask.secret === this.now.secret && ask.awake === this.now.awake) return;
    this.now = ask;
    void this.native?.setScreen(ask).catch(() => undefined);
  }
}

function asked(root: ActivatedRouteSnapshot): PhoneScreen {
  let route = root;
  while (route.firstChild) route = route.firstChild;
  const { screen } = route.data as Partial<ScreenData>;
  return { secret: screen?.secret ?? false, awake: screen?.awake ?? false };
}
