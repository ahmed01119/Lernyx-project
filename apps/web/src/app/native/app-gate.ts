import { inject, Injectable, signal } from '@angular/core';
import { AuthService } from '../core/auth/auth.service';

/**
 * What stands before the pages of the phone app: nothing, no connection to resume the session
 * with, or an app older than the API still serves (D124 rule 8).
 */
@Injectable({ providedIn: 'root' })
export class AppGate {
  private readonly auth = inject(AuthService);
  readonly state = signal<'open' | 'offline' | 'update'>('open');

  /** On start-up and on trying again: resumes the session. */
  async enter(): Promise<void> {
    await this.auth.restore();
    if (this.state() === 'update') return;
    this.state.set(this.auth.status() === 'unknown' ? 'offline' : 'open');
  }
}
