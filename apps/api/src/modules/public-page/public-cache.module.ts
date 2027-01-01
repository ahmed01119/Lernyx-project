import { Global, Module } from '@nestjs/common';
import { ForgetPublicPage, PublicPageCache } from './application/public-page.cache.js';

/**
 * Global so any module whose changes show on a public page (a center's branches, groups and
 * teachers, M5.4a) can drop the cached answers without importing the public page module.
 */
@Global()
@Module({
  providers: [PublicPageCache, ForgetPublicPage],
  exports: [PublicPageCache, ForgetPublicPage],
})
export class PublicCacheModule {}
