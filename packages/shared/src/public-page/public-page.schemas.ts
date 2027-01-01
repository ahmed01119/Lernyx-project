import { z } from 'zod';
import type { LessonKind } from '../content/content.schemas.js';
import { normalizeEgyptianMobile } from '../auth/identifier.js';
import type { PublicBundleCard } from '../commerce/bundles.schemas.js';
import type { PublicPrice } from '../commerce/pricing.schemas.js';
import type { CourseRating, PublicReviewPage } from '../reviews/review.schemas.js';

// A teacher's public page (M1.4): what the teacher writes about themselves and how students reach
// them. Shown at /t/:slug to anyone, without signing in.

export const HEADLINE_MAX = 80;
export const BIO_MAX = 600;
/** The photo is cropped square in the browser and sent at this size. */
export const PHOTO_SIZE_PX = 512;
/** Limit for the cropped photo the browser sends (the original may be larger, up to 5 MB). */
export const PHOTO_MAX_BYTES = 1024 * 1024;
/** Limit for the original picture the teacher picks, before it is cropped. */
export const PHOTO_SOURCE_MAX_BYTES = 5 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

export const SOCIAL_NETWORKS = ['facebook', 'youtube', 'tiktok', 'telegram'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
export type SocialLinks = Record<SocialNetwork, string | null>;

// Addresses each network uses, with and without "www." / "m.".
const HOSTS: Record<SocialNetwork, readonly string[]> = {
  facebook: ['facebook.com', 'fb.com', 'fb.me'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
  telegram: ['t.me', 'telegram.me'],
};

/**
 * A link to the teacher's page on a network, cleaned up (https, no "www."), or null when the text
 * is not a link to that network. Typing "facebook.com/mr.hany" without https works.
 */
export function normalizeSocialLink(network: SocialNetwork, input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m|mobile|vm)\./, '');
  if (!HOSTS[network].includes(host)) return null;
  // The bare site is not the teacher's page.
  if (url.pathname.replace(/\/+$/, '') === '' && !url.search) return null;
  const out = `https://${host}${url.pathname}${url.search}`;
  return out.length <= 300 ? out : null;
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'TOO_LONG')
    .transform((v) => v || null);

const socialLink = (network: SocialNetwork) =>
  z
    .string()
    .trim()
    .max(300, 'TOO_LONG')
    .transform((v, ctx) => {
      if (!v) return null;
      const link = normalizeSocialLink(network, v);
      if (!link) ctx.addIssue({ code: 'custom', message: 'INVALID_LINK' });
      return link;
    });

/** Saving the page's text and contacts. Empty fields are stored as nothing. */
export const publicPageSchema = z.object({
  version: z.number().int().min(1),
  headline: optionalText(HEADLINE_MAX),
  bio: optionalText(BIO_MAX),
  whatsapp: z
    .string()
    .trim()
    .max(30, 'INVALID_PHONE')
    .transform((v, ctx) => {
      if (!v) return null;
      const phone = normalizeEgyptianMobile(v);
      if (!phone) ctx.addIssue({ code: 'custom', message: 'INVALID_PHONE' });
      return phone;
    }),
  links: z.object({
    facebook: socialLink('facebook'),
    youtube: socialLink('youtube'),
    tiktok: socialLink('tiktok'),
    telegram: socialLink('telegram'),
  }),
  /** Listed in the platform's teacher directory for students (D102). */
  inDirectory: z.boolean('INVALID').default(true),
  /** A center takes booking requests from its page (M5.5d, D106); a teacher's page ignores it. */
  acceptsBookings: z.boolean('INVALID').default(true),
});
export type PublicPageInput = z.input<typeof publicPageSchema>;

/** The page as its teacher edits it. */
export interface PublicPageSettings {
  slug: string;
  name: string;
  headline: string | null;
  bio: string | null;
  /** E.164 (+2010…). */
  whatsapp: string | null;
  links: SocialLinks;
  photoUrl: string | null;
  /** Listed in the platform's teacher directory for students (D102). */
  inDirectory: boolean;
  /** A center takes booking requests from its page (D106). */
  acceptsBookings: boolean;
  version: number;
  updatedAt: string | null;
}

/** Finds the picture type from its first bytes, not its name or declared type. */
export function detectPhotoType(head: Uint8Array): PhotoType | null {
  const at = (i: number) => head[i];
  if (head.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (head.length >= 8 && png.every((b, i) => at(i) === b)) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  if (head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** wa.me address for a stored number (digits only, no plus). */
export function whatsappUrl(e164: string): string {
  return `https://wa.me/${e164.replace(/\D/g, '')}`;
}

// ---- What anyone sees at /t/:slug (M1.4b) ----

/** A taxonomy name in both languages, so a page renders in either without another request. */
export interface LocalizedName {
  ar: string;
  en: string;
}

/** A published course as a card on the teacher's page. Counts include only lessons that show. */
export interface PublicCourseCard {
  id: string;
  title: string;
  kind: 'REGULAR' | 'REVISION';
  description: string | null;
  grade: LocalizedName;
  subject: LocalizedName;
  unitCount: number;
  lessonCount: number;
  freeLessonCount: number;
  publishedAt: string;
  /** Null when the course is not for sale (M2.1). */
  price: PublicPrice | null;
  /** Null until enough students rated it (M2.4c). */
  rating: CourseRating | null;
}

export interface PublicTeacherSummary {
  /** A center's page lives at /c/:slug (M5.4); its course and book pages keep /t/:slug/…. */
  kind: 'TEACHER' | 'CENTER';
  slug: string;
  name: string;
  headline: string | null;
  photoUrl: string | null;
  /** E.164; the page builds the wa.me address. */
  whatsapp: string | null;
}

export interface PublicTeacher extends PublicTeacherSummary {
  bio: string | null;
  links: SocialLinks;
  /** From the published courses, then books, each once, in their order. */
  subjects: LocalizedName[];
  grades: LocalizedName[];
  courses: PublicCourseCard[];
  /** Published books, newest first (M1.6b). */
  books: PublicBookCard[];
  /** Bundles that can be bought now (M8.2). */
  bundles: PublicBundleCard[];
}

export interface PublicLesson {
  id: string;
  /** Exams (M3.2), assignments (M3.5) and live classes (M7.1) are listed with the lessons. */
  kind: LessonKind;
  title: string;
  isFreePreview: boolean;
  /** A live class's time; null for the rest. */
  startsAt: string | null;
}

export interface PublicUnit {
  id: string;
  title: string;
  lessons: PublicLesson[];
}

/** A course page: units and the lessons that show now. Hidden or not-yet-released ones are left out. */
export interface PublicCourse extends PublicCourseCard {
  units: PublicUnit[];
  teacher: PublicTeacherSummary;
  /** Can be paid for by transfer (M2.3): it has a price and the teacher has an open account. */
  transfer: boolean;
  /** Published books the teacher linked to this course ("the course's book", M1.6b). */
  books: PublicBookCard[];
  /** The latest written ratings; empty while `rating` is null (M2.4c). */
  reviews: PublicReviewPage;
}

// ---- Books on the public pages (M1.6b) ----

/** A published book as a card. */
export interface PublicBookCard {
  id: string;
  title: string;
  grade: LocalizedName;
  subject: LocalizedName;
  coverUrl: string | null;
  pageCount: number | null;
  /** Pages anyone can read for free, from the start of the book; 0 means no sample. */
  samplePages: number;
  alsoPrinted: boolean;
  publishedAt: string;
  /** Null when the book is not for sale (M2.1). */
  price: PublicPrice | null;
}

/** A book's page, /t/:slug/b/:bookId. The sample opens through its own address. */
export interface PublicBook extends PublicBookCard {
  description: string | null;
  /** What is on show once the book had more than one edition (M9.2). */
  edition: { number: number; label: string | null; changes: string | null } | null;
  /** Live courses the book goes with. */
  courses: { id: string; title: string }[];
  teacher: PublicTeacherSummary;
  /** Can be paid for by transfer (M2.3). */
  transfer: boolean;
}

// ---- A center's page, /c/:slug (M5.4a) ----

export interface PublicBranch {
  id: string;
  name: string;
  /** A code from GOVERNORATES. */
  governorate: string;
  area: string | null;
  address: string | null;
  /** E.164 mobile; the page offers WhatsApp on it. */
  phone: string | null;
  mapUrl: string | null;
}

/** A teacher as the center shows them; `id` is their place in the center, not their account. */
export interface PublicCenterTeacher {
  id: string;
  name: string;
  subjects: LocalizedName[];
  grades: LocalizedName[];
}

export interface PublicGroupSlot {
  /** 0 is Sunday. */
  weekday: number;
  startMinute: number;
  durationMinutes: number;
}

/** A listed group of the current academic year, with its weekly times. */
export interface PublicGroup {
  id: string;
  name: string;
  teacherId: string;
  branchId: string;
  subject: LocalizedName;
  grade: LocalizedName;
  mode: 'IN_PERSON' | 'ONLINE' | 'BOTH';
  paymentType: 'MONTHLY' | 'PER_SESSION' | 'FREE_WITH_COURSE';
  pricePiasters: number | null;
  /** The live course that comes with a free group; null when it is not live. */
  course: { id: string; title: string } | null;
  slots: PublicGroupSlot[];
}

export interface PublicCenterCourseCard extends PublicCourseCard {
  /** The shown teachers linked to the course. */
  teacherIds: string[];
}

export interface PublicCenter extends PublicTeacher {
  kind: 'CENTER';
  branches: PublicBranch[];
  /** Shown teachers, in the order the center set. */
  teachers: PublicCenterTeacher[];
  groups: PublicGroup[];
  courses: PublicCenterCourseCard[];
  /** Students may ask for a place in a listed group from the page (M5.5d, D106). */
  acceptsBookings: boolean;
}

/** The center's order of its teachers on its page, and which are hidden (M5.4a). */
export const publicTeachersSchema = z.object({
  order: z.array(z.uuid('INVALID')).max(500, 'INVALID'),
  hidden: z.array(z.uuid('INVALID')).max(500, 'INVALID'),
});
export type PublicTeachersInput = z.input<typeof publicTeachersSchema>;

export interface PublicTeacherSetting {
  /** The teacher's place in the center. */
  id: string;
  fullName: string;
  hidden: boolean;
}

/**
 * Filters of the students' teacher directory (D102). Subjects and grades go by their Arabic name.
 * Without `grade`, the student's own grade applies; an empty `grade` means every grade.
 */
export const directoryQuerySchema = z.object({
  subject: z.string().trim().max(80).optional(),
  grade: z.string().trim().max(80).optional(),
  q: z.string().trim().max(60).optional(),
  /** How many were shown already. */
  cursor: z
    .string()
    .regex(/^\d{1,5}$/, 'INVALID')
    .optional(),
});
export type DirectoryQuery = z.output<typeof directoryQuerySchema>;

/** Cards on one page of the directory. */
export const DIRECTORY_PAGE_SIZE = 12;

/** A teacher or a center in the students' directory (D102). */
export interface DirectoryEntry {
  kind: 'TEACHER' | 'CENTER';
  /** The workspace's address. */
  slug: string;
  /** On a center's own platform, a teacher of the center: their page inside it (member id). */
  teacherId: string | null;
  name: string;
  headline: string | null;
  photoUrl: string | null;
  subjects: LocalizedName[];
  grades: LocalizedName[];
  courseCount: number;
  bookCount: number;
  /** Centers only: the teachers and the groups they show. */
  teacherCount: number;
  groupCount: number;
  /** Over all its rated courses. */
  rating: { average: number; count: number } | null;
  /** The student holds or held something there. */
  mine: boolean;
}

// ---- Exploring the platform, /explore (M9.3) ----

export const EXPLORE_KINDS = ['COURSE', 'BOOK', 'TEACHER'] as const;
export type ExploreKind = (typeof EXPLORE_KINDS)[number];
/** Newest first, best rated first, or cheapest first. */
export const EXPLORE_SORTS = ['NEW', 'RATING', 'PRICE'] as const;
export type ExploreSort = (typeof EXPLORE_SORTS)[number];

/** Subjects and grades go by their Arabic name, as in the directory. */
export const exploreQuerySchema = z.object({
  kind: z.enum(EXPLORE_KINDS).default('COURSE'),
  q: z.string().trim().max(60).optional(),
  subject: z.string().trim().max(80).optional(),
  grade: z.string().trim().max(80).optional(),
  /** Courses with a free lesson, books with free pages. */
  free: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  sort: z.enum(EXPLORE_SORTS).default('NEW'),
  /** How many were shown already. */
  cursor: z
    .string()
    .regex(/^\d{1,5}$/, 'INVALID')
    .optional(),
});
export type ExploreQuery = z.output<typeof exploreQuerySchema>;

/** Cards on one page of the explore page. */
export const EXPLORE_PAGE_SIZE = 24;

/** Whose course or book it is, as its card names them. */
export type ExploreTeacher = Pick<PublicTeacherSummary, 'kind' | 'slug' | 'name' | 'photoUrl'>;

export interface ExploreCourse extends PublicCourseCard {
  teacher: ExploreTeacher;
}

export interface ExploreBook extends PublicBookCard {
  teacher: ExploreTeacher;
}

/** Only the kind asked for is filled. */
export interface ExplorePage {
  courses: ExploreCourse[];
  books: ExploreBook[];
  teachers: Omit<DirectoryEntry, 'mine' | 'teacherId'>[];
  /** Of every kind, matching the same words and filters. */
  total: Record<ExploreKind, number>;
  nextCursor: string | null;
  /** What the filters can pick, over everything of the kind. */
  subjects: LocalizedName[];
  grades: LocalizedName[];
}

export interface TeacherDirectory {
  items: DirectoryEntry[];
  nextCursor: string | null;
  /** All matching the filters. */
  total: number;
  /** What the filters can pick, over the whole directory. */
  subjects: LocalizedName[];
  grades: LocalizedName[];
  /** The grade filter applied (Arabic name), the student's own when none was asked; null: all. */
  grade: string | null;
}
