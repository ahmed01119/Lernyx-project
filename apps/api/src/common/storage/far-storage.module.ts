import { Global, Module } from '@nestjs/common';
import { S3Disk, type StorageDisk } from '@nestjs/storage';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';

/** The S3-compatible storage files move to (M12.3), or null: they stay on the server's disk. */
export const FAR_STORAGE = Symbol('FAR_STORAGE');
export type FarStorage = StorageDisk | null;

export function farStorageFromEnv(env: Env): FarStorage {
  if (!env.FILES_S3_BUCKET) return null;
  return new S3Disk({
    bucket: env.FILES_S3_BUCKET,
    region: env.FILES_S3_REGION,
    endpoint: env.FILES_S3_ENDPOINT,
    // Every company takes the bucket in the path; not all take it in the host name.
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.FILES_S3_ACCESS_KEY_ID!,
      secretAccessKey: env.FILES_S3_SECRET_ACCESS_KEY!,
    },
  });
}

@Global()
@Module({
  providers: [{ provide: FAR_STORAGE, inject: [ENV], useFactory: farStorageFromEnv }],
  exports: [FAR_STORAGE],
})
export class FarStorageModule {}
