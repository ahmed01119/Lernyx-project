import { inject, Injectable } from '@angular/core';
import { NATIVE_APP } from './native-app';

/** Opens a file or an address that is still to be asked for, beside the page. */
@Injectable({ providedIn: 'root' })
export class Outside {
  private readonly native = inject(NATIVE_APP);

  /** Rejects when `address` does. Call it inside the click. */
  async open(address: () => Promise<string>): Promise<void> {
    if (this.native) {
      await this.native.openOutside(new URL(await address(), this.native.apiOrigin).href);
      return;
    }
    // Opened before the address arrives, so the browser does not block it as a pop-up.
    const tab = window.open('', '_blank');
    try {
      const url = await address();
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.href = url;
      }
    } catch (e) {
      tab?.close();
      throw e;
    }
  }
}
