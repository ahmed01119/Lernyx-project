import { HttpClient } from '@angular/common/http';
import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import type { PushDevice } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../core/api/api-error';
import { AuthService } from '../core/auth/auth.service';
import { appHome } from '../core/auth/guards';
import { LanguageService } from '../core/i18n/language.service';
import { NATIVE_APP, type PhonePush } from '../core/native/native-app';
import { NotificationsApi } from '../features/notifications/notifications.api';

/**
 * Notifications on the phone (M11.3, D124 rule 10): asks for permission once a student or a parent
 * is signed in, tells the API where to send them, and opens what one is about.
 */
@Injectable({ providedIn: 'root' })
export class PhoneNotifications {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);
  private readonly router = inject(Router);
  private readonly bell = inject(NotificationsApi);
  private readonly push = inject(NATIVE_APP)?.push ?? null;
  private readonly url = `${API}/me/push`;

  /** `none`: not offered. `blocked`: refused in the phone's own settings. */
  readonly state = signal<'none' | 'on' | 'off' | 'blocked'>('none');
  private work: Promise<void> = Promise.resolve();
  private signedIn = false;

  constructor() {
    const push = this.push;
    if (!push) return;
    push.onOpened((id) => void this.open(id));
    push.onReceived(() => void this.bell.refreshUnread());
    effect(() => {
      const user = this.auth.user();
      // They are written in the language of the app.
      this.language.lang();
      untracked(() => {
        if (user) {
          this.signedIn = true;
          if (appHome(user.roles) !== '/website-only') void this.refresh();
        } else if (this.signedIn) {
          this.signedIn = false;
          this.state.set('none');
          // The next person on this phone does not see them.
          void push.clear().catch(() => undefined);
        }
      });
    });
  }

  /** Asks if it was never asked, and registers unless turned off. A refusal counts as turning off. */
  refresh(): Promise<void> {
    return this.inTurn(async () => {
      const push = this.push;
      if (!push || !this.auth.user()) return;
      const { data } = await firstValueFrom(
        this.http.get<{ data: { available: boolean } }>(this.url),
      );
      const permission = data.available ? await push.permission() : 'none';
      if (permission === 'none') this.state.set('none');
      else if (permission === 'denied') this.state.set('blocked');
      else if (await push.turnedOff()) this.state.set('off');
      else if (permission === 'granted' || (await push.ask())) await this.register();
      else {
        await push.setTurnedOff(true);
        await this.refused(push);
      }
    });
  }

  turnOn(): Promise<void> {
    return this.inTurn(async () => {
      const push = this.push;
      if (!push) return;
      const allowed = (await push.permission()) === 'granted' || (await push.ask());
      if (!allowed) return this.refused(push);
      await this.register();
      await push.setTurnedOff(false);
    }, true);
  }

  turnOff(): Promise<void> {
    return this.inTurn(async () => {
      await firstValueFrom(this.http.delete(this.url));
      await this.push?.setTurnedOff(true);
      this.state.set('off');
    }, true);
  }

  /** Android can be asked once more, by the button; after that only its settings help. */
  private async refused(push: PhonePush): Promise<void> {
    this.state.set((await push.permission()) === 'denied' ? 'blocked' : 'off');
  }

  private async register(): Promise<void> {
    const push = this.push;
    if (!push) return;
    const device: PushDevice = {
      installationId: await push.register(this.transloco.translate('notifications.title')),
      locale: this.language.lang(),
    };
    // Signed out while Firebase was answering.
    if (!this.auth.user()) return;
    await firstValueFrom(this.http.put(this.url, device));
    this.state.set('on');
  }

  /** The phone's list holds only an id; the API says where it goes, and marks it as read. */
  private async open(id: string | null): Promise<void> {
    const user = this.auth.user();
    if (!user) return;
    const home = appHome(user.roles);
    let link: string | null = null;
    try {
      if (id) {
        const res = await firstValueFrom(
          this.http.post<{ data: { link: string | null } }>(
            `${API}/me/notifications/${id}/open`,
            {},
          ),
        );
        link = res.data.link;
        void this.bell.refreshUnread();
      }
    } catch {
      // Another account's, or no connection: the list says what there is.
    }
    await this.router.navigateByUrl(link ?? `${home}/notifications`);
  }

  /**
   * One at a time: signing in and a change of language come close together. On its own it fails
   * quietly, since the next start of the app tries again; `loud` is for what the person pressed.
   */
  private inTurn(work: () => Promise<void>, loud = false): Promise<void> {
    const next = this.work.then(work);
    this.work = next.catch(() => undefined);
    return loud ? next : this.work;
  }
}
