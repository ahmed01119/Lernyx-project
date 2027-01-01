import { z } from 'zod';
import { RESERVED_SLUGS } from '../workspaces/workspace.schemas.js';

// A teacher's own platform (M2.5, D84): the platform shown under the teacher's name, logo and
// colour at `<address>.<platform domain>`. Asked for by the owner, approved by the Super Admin.

export const PLATFORM_NAME_MIN = 2;
export const PLATFORM_NAME_MAX = 60;
/** Side of the stored logo, in pixels; the uploaded square must be at least LOGO_MIN_PX. */
export const LOGO_SIZE_PX = 512;
export const LOGO_MIN_PX = 256;
export const LOGO_MAX_BYTES = 1024 * 1024;
export const PLATFORM_REJECT_REASON_MAX = 300;
/** An address given up (changed) keeps sending visitors to the new one this long (D84 decision 2). */
export const OLD_ADDRESS_DAYS = 90;

/** Names used by the platform's own hosts, on top of the words a page address cannot be. */
export const RESERVED_PLATFORM_ADDRESSES: ReadonlySet<string> = new Set([
  ...RESERVED_SLUGS,
  'cdn',
  'img',
  'images',
  'media',
  'files',
  'upload',
  'uploads',
  'smtp',
  'imap',
  'pop',
  'ftp',
  'ns1',
  'ns2',
  'dev',
  'staging',
  'test',
  'preview',
  'demo',
  'beta',
  'm',
  'mobile',
  'web',
  'portal',
  'platform',
  'billing',
  'pay',
  'payments',
]);

/** `<address>.lernova.com`: lower-case Latin letters, digits and single hyphens, 3–30. */
export const platformAddressSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'TOO_SHORT')
  .max(30, 'TOO_LONG')
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'INVALID_SLUG')
  .refine((address) => !RESERVED_PLATFORM_ADDRESSES.has(address), 'SLUG_RESERVED');

/**
 * Colours a platform may use, each tested for contrast in both themes (D84 decision 6). `text` is
 * the accent used for text on light backgrounds; `on` is the text written on the accent.
 */
export const PLATFORM_COLORS = {
  red: { light: '#e5383b', text: '#c8262a', dark: '#ff5a5f', onDark: '#111212' },
  blue: { light: '#2563eb', text: '#1d4ed8', dark: '#60a5fa', onDark: '#0b1220' },
  indigo: { light: '#4338ca', text: '#3730a3', dark: '#818cf8', onDark: '#0f0d2e' },
  purple: { light: '#7c3aed', text: '#6d28d9', dark: '#a78bfa', onDark: '#160b2e' },
  pink: { light: '#be185d', text: '#9d174d', dark: '#f472b6', onDark: '#2a0816' },
  orange: { light: '#c2410c', text: '#9a3412', dark: '#fb923c', onDark: '#2a1202' },
  green: { light: '#15803d', text: '#166534', dark: '#4ade80', onDark: '#05240f' },
  teal: { light: '#0f766e', text: '#115e59', dark: '#2dd4bf', onDark: '#062420' },
} as const;
export type PlatformColor = keyof typeof PLATFORM_COLORS;
export const PLATFORM_COLOR_KEYS = Object.keys(PLATFORM_COLORS) as PlatformColor[];

/**
 * The owner's form. Before the platform is live the whole of it is a request; once live, the
 * colour changes at once and a new name or address waits for the Super Admin (D84 decision 2).
 */
export const ownPlatformSchema = z.object({
  version: z.number().int().min(0),
  name: z.string().trim().min(PLATFORM_NAME_MIN, 'TOO_SHORT').max(PLATFORM_NAME_MAX, 'TOO_LONG'),
  address: platformAddressSchema,
  color: z.enum(PLATFORM_COLOR_KEYS as [PlatformColor, ...PlatformColor[]], 'INVALID'),
});
export type OwnPlatformInput = z.input<typeof ownPlatformSchema>;

export const decidePlatformSchema = z
  .object({
    version: z.number().int().min(1),
    approve: z.boolean(),
    reason: z.string().trim().max(PLATFORM_REJECT_REASON_MAX, 'TOO_LONG').default(''),
  })
  .refine((d) => d.approve || d.reason.length > 0, {
    path: ['reason'],
    message: 'REQUIRED',
  });

export const suspendPlatformSchema = z
  .object({
    version: z.number().int().min(1),
    suspend: z.boolean(),
    reason: z.string().trim().max(PLATFORM_REJECT_REASON_MAX, 'TOO_LONG').default(''),
  })
  .refine((d) => !d.suspend || d.reason.length > 0, { path: ['reason'], message: 'REQUIRED' });

export const PLATFORM_LIST_STATES = ['pending', 'live', 'all'] as const;
export const adminPlatformsQuerySchema = z.object({
  state: z.enum(PLATFORM_LIST_STATES, 'INVALID').default('pending'),
});

export const addressQuerySchema = z.object({ address: z.string().max(100) });

/**
 * NONE: nothing asked yet. PENDING / REJECTED: the first request. LIVE: approved, maybe with a
 * change waiting (see `request`). SUSPENDED: stopped by the Super Admin.
 */
export type OwnPlatformState = 'NONE' | 'PENDING' | 'REJECTED' | 'LIVE' | 'SUSPENDED';

export interface PlatformRequest {
  name: string;
  address: string;
  state: 'PENDING' | 'REJECTED';
  reason: string | null;
  at: string;
}

/** What the owner sees. `host` is `<address>.<domain>` of the live platform. */
export interface OwnPlatform {
  /** The workspace's plan includes it (D84 decision 1). */
  allowed: boolean;
  state: OwnPlatformState;
  live: { name: string; address: string; host: string } | null;
  request: PlatformRequest | null;
  color: PlatformColor;
  logoUrl: string | null;
  suspendedReason: string | null;
  /** The platform's domain, for showing `<address>.<domain>` while typing. */
  domain: string;
  /** Suggestions for a first request: the workspace's name and page address. */
  suggested: { name: string; address: string };
  version: number;
}

export interface AddressCheck {
  address: string;
  available: boolean;
  /** Why not: TAKEN, INVALID_SLUG, SLUG_RESERVED, TOO_SHORT, TOO_LONG. */
  reason: string | null;
}

/** What the Super Admin sees of one platform. */
export interface AdminPlatform {
  /** A teacher's or a center's platform (M5.4b). */
  workspace: { id: string; name: string; slug: string; type: 'TEACHER' | 'CENTER' };
  state: OwnPlatformState;
  live: { name: string; address: string; host: string } | null;
  request: PlatformRequest | null;
  color: PlatformColor;
  logoUrl: string | null;
  suspendedReason: string | null;
  allowed: boolean;
  domain: string;
  version: number;
  updatedAt: string;
}

export const platformHostQuerySchema = z.object({
  host: z.string().trim().toLowerCase().min(1).max(253),
});

/** A live platform as its visitors see it (M2.5b). */
export interface PlatformBrand {
  workspaceId: string;
  /** A teacher's platform opens on the teacher's page, a center's on the center's (M5.4b). */
  workspaceType: 'TEACHER' | 'CENTER';
  /** The page address: the platform's home is that page. */
  slug: string;
  name: string;
  address: string;
  host: string;
  /** `<protocol>//<host>` of the platform. */
  origin: string;
  color: PlatformColor;
  logoUrl: string | null;
  /** Lernova itself (`APP_URL`), for "Powered by Lernova" and the teacher's console. */
  mainUrl: string;
}

/**
 * What a host name opened in the browser is (M2.5b). MAIN: Lernova itself, or any host that is not
 * `<address>.<domain>`. PLATFORM: a live teacher's platform. MOVED: an old address (D86 decision
 * 2); go to `to` with the same path. ENDED: the platform was stopped or its plan no longer
 * includes it; every page says so and points its students to Lernova (D86 decision 7). UNKNOWN: no
 * platform at that address.
 */
export type PlatformHost =
  | { kind: 'MAIN' }
  | { kind: 'PLATFORM'; platform: PlatformBrand }
  | { kind: 'MOVED'; to: string; keepPath: boolean }
  | { kind: 'ENDED'; name: string; mainUrl: string }
  | { kind: 'UNKNOWN' };
