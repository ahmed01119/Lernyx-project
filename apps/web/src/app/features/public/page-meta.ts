import { DOCUMENT } from '@angular/common';
import { inject, Injectable, RESPONSE_INIT } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

export interface PageMetaFields {
  title: string;
  description: string;
  /** A path on this site or an absolute address. */
  image?: string | null;
}

/**
 * Title, description and link-preview tags of a public page (M1.4b), so a page shared on WhatsApp
 * or Facebook shows the teacher's name, line and photo. Set while rendering on the server.
 */
@Injectable({ providedIn: 'root' })
export class PageMeta {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly document = inject(DOCUMENT);
  private readonly response = inject(RESPONSE_INIT, { optional: true });

  set(fields: PageMetaFields): void {
    const origin = this.document.location?.origin ?? '';
    const description = fields.description.replace(/\s+/g, ' ').trim().slice(0, 200);
    this.title.setTitle(fields.title);
    this.tag('name', 'description', description);
    this.tag('property', 'og:title', fields.title);
    this.tag('property', 'og:description', description);
    this.tag('property', 'og:type', 'profile');
    this.tag('property', 'og:url', `${origin}${this.document.location?.pathname ?? ''}`);
    if (fields.image) {
      this.tag(
        'property',
        'og:image',
        fields.image.startsWith('/') ? origin + fields.image : fields.image,
      );
      this.tag('name', 'twitter:card', 'summary');
    } else {
      this.meta.removeTag('property="og:image"');
    }
  }

  /**
   * Structured data for search engines (schema.org JSON-LD), one script per page; null removes it.
   * `<` is escaped so text from the page cannot close the script.
   */
  structured(data: object | null): void {
    const id = 'lx-structured';
    this.document.getElementById(id)?.remove();
    if (!data) return;
    const script = this.document.createElement('script');
    script.id = id;
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify(data).replace(/</g, '\\u003c');
    this.document.head.appendChild(script);
  }

  /** The page does not exist: search engines and link previews are told so. */
  notFound(title: string): void {
    this.title.setTitle(title);
    this.tag('name', 'robots', 'noindex');
    if (this.response) this.response.status = 404;
  }

  private tag(attribute: 'name' | 'property', key: string, content: string): void {
    this.meta.updateTag({ [attribute]: key, content });
  }
}
