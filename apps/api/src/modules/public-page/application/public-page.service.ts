import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  detectPhotoType,
  PHOTO_MAX_BYTES,
  type PublicPageSettings,
  type publicPageSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import type { WorkspaceProfileRow } from '../infrastructure/public-page.schema.js';
import { PublicPageRepository } from '../infrastructure/public-page.repository.js';
import { PHOTO_STORAGE, type PhotoStorage } from './photo-storage.port.js';
import { DirectoryCache } from './directory.cache.js';

type PageInput = z.output<typeof publicPageSchema>;

const EMPTY = {
  headline: null,
  bio: null,
  photoRef: null,
  whatsapp: null,
  facebookUrl: null,
  youtubeUrl: null,
  tiktokUrl: null,
  telegramUrl: null,
  inDirectory: true,
  acceptsBookings: true,
  version: 0,
} satisfies Omit<WorkspaceProfileRow, 'workspaceId' | 'createdAt' | 'updatedAt'>;

/**
 * The teacher's own view of their public page (M1.4a): text, contacts and photo. Each change is
 * audited. The page itself (/t/:slug) reads the same row in M1.4b.
 */
@Injectable()
export class PublicPageService {
  private readonly logger = new Logger(PublicPageService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: PublicPageRepository,
    private readonly audit: AuditLogWriter,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
    private readonly directory: DirectoryCache,
  ) {}

  async get(): Promise<PublicPageSettings> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const profile = await this.repo.profile(tx, workspaceId);
      return this.toSettings(tx, workspaceId, profile);
    });
  }

  async save(input: PageInput): Promise<PublicPageSettings> {
    const { workspaceId } = actingMember();
    const settings = await this.database.transaction(async (tx) => {
      const current = (await this.repo.profile(tx, workspaceId, true)) ?? EMPTY;
      // A page never saved has version 0 here; the web app sends 1 for it (versions start at 1).
      if (Math.max(current.version, 1) !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: Math.max(current.version, 1) },
        });
      }
      const next = {
        headline: input.headline,
        bio: input.bio,
        whatsapp: input.whatsapp,
        facebookUrl: input.links.facebook,
        youtubeUrl: input.links.youtube,
        tiktokUrl: input.links.tiktok,
        telegramUrl: input.links.telegram,
        inDirectory: input.inDirectory,
        acceptsBookings: input.acceptsBookings,
      };
      const saved = await this.repo.save(tx, workspaceId, {
        ...next,
        photoRef: current.photoRef,
        version: Math.max(current.version, 1) + 1,
      });
      await this.audit.record(tx, {
        action: 'workspace.public_page.update',
        entityType: 'workspace',
        entityId: workspaceId,
        before: textOf(current),
        after: next,
      });
      return this.toSettings(tx, workspaceId, saved);
    });
    // The directory is cached apart from the page; a change of listing shows at once.
    await this.directory.forget();
    return settings;
  }

  /** Replaces the photo. The bytes were read by the controller, up to the limit. */
  async setPhoto(bytes: Uint8Array): Promise<PublicPageSettings> {
    if (bytes.length > PHOTO_MAX_BYTES) {
      throw new AppError('PHOTO_TOO_LARGE', HttpStatus.PAYLOAD_TOO_LARGE, {
        extensions: { limitBytes: PHOTO_MAX_BYTES },
      });
    }
    const type = detectPhotoType(bytes.subarray(0, 16));
    if (!type) throw new AppError('PHOTO_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
    const { workspaceId } = actingMember();
    const ref = await this.photos.save(workspaceId, bytes, type);
    try {
      return await this.changePhoto(workspaceId, ref);
    } catch (error) {
      await this.photos.remove(ref);
      throw error;
    }
  }

  removePhoto(): Promise<PublicPageSettings> {
    return this.changePhoto(actingMember().workspaceId, null);
  }

  private async changePhoto(workspaceId: string, ref: string | null): Promise<PublicPageSettings> {
    let old: string | null = null;
    const settings = await this.database.transaction(async (tx) => {
      const current = (await this.repo.profile(tx, workspaceId, true)) ?? EMPTY;
      old = current.photoRef;
      const saved = await this.repo.save(tx, workspaceId, {
        ...textOf(current),
        photoRef: ref,
        version: Math.max(current.version, 1) + 1,
      });
      await this.audit.record(tx, {
        action: 'workspace.public_page.photo',
        entityType: 'workspace',
        entityId: workspaceId,
        before: { photo: current.photoRef !== null },
        after: { photo: ref !== null },
      });
      return this.toSettings(tx, workspaceId, saved);
    });
    await this.directory.forget();
    // The old picture goes only after the new state is saved; a failure here leaves a stray file.
    if (old && old !== ref) {
      await this.photos.remove(old).catch((error: unknown) => {
        this.logger.warn(`Could not remove old photo ${old}: ${String(error)}`);
      });
    }
    return settings;
  }

  private async toSettings(
    tx: Tx,
    workspaceId: string,
    profile: WorkspaceProfileRow | undefined,
  ): Promise<PublicPageSettings> {
    const workspace = (await this.repo.workspace(tx, workspaceId))!;
    const p = profile ?? EMPTY;
    return {
      slug: workspace.slug,
      name: workspace.name,
      headline: p.headline,
      bio: p.bio,
      whatsapp: p.whatsapp,
      links: {
        facebook: p.facebookUrl,
        youtube: p.youtubeUrl,
        tiktok: p.tiktokUrl,
        telegram: p.telegramUrl,
      },
      photoUrl: p.photoRef ? this.photos.url(p.photoRef) : null,
      inDirectory: p.inDirectory,
      acceptsBookings: p.acceptsBookings,
      version: Math.max(p.version, 1),
      updatedAt: profile ? profile.updatedAt.toISOString() : null,
    };
  }
}

function textOf(p: typeof EMPTY | WorkspaceProfileRow) {
  return {
    headline: p.headline,
    bio: p.bio,
    whatsapp: p.whatsapp,
    facebookUrl: p.facebookUrl,
    youtubeUrl: p.youtubeUrl,
    tiktokUrl: p.tiktokUrl,
    telegramUrl: p.telegramUrl,
    inDirectory: p.inDirectory,
    acceptsBookings: p.acceptsBookings,
  };
}
