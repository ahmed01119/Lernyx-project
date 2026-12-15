import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';

/** Marks an endpoint as reachable without signing in. Everything else requires an access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
