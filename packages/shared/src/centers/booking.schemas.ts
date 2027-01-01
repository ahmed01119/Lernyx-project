import { z } from 'zod';
import { normalizeEgyptianMobile } from '../auth/identifier.js';
import type { StudentClash } from './enrollment.schemas.js';
import type { GroupMode } from './group.schemas.js';

// Free places and booking from the center's page (M5.5d, D106).

/** At most this many places left shows as "few places". */
export const FEW_PLACES = 3;
/** A request nobody answered ends after this many days. */
export const BOOKING_DAYS = 7;
/** Open requests a student may have in one center at once. */
export const MAX_OPEN_BOOKINGS = 3;

/** How a listed group's places show on the center's page: never the number itself. */
export type PlaceStatus = 'OPEN' | 'FEW' | 'FULL';

export interface CenterPlaces {
  /** By group id, for the groups listed on the page. */
  groups: Record<string, PlaceStatus>;
}

/**
 * A student asks for a place in a listed group. The phone is needed only when the account has no
 * confirmed phone: the center works by phone.
 */
export const bookingSchema = z.object({
  center: z.string('INVALID').trim().toLowerCase().min(1, 'REQUIRED').max(63, 'INVALID'),
  groupId: z.uuid('INVALID'),
  phone: z
    .string('INVALID_PHONE')
    .trim()
    .max(30, 'INVALID_PHONE')
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const e164 = normalizeEgyptianMobile(v);
      if (!e164) ctx.addIssue({ code: 'custom', message: 'INVALID_PHONE' });
      return e164 ?? undefined;
    }),
});
export type BookingInput = z.input<typeof bookingSchema>;

/** The desk confirms a request as a place, or as a place on the waitlist when the group is full. */
export const confirmBookingSchema = z.object({
  as: z.enum(['PLACE', 'WAITLIST'], 'INVALID').default('PLACE'),
});
export type ConfirmBookingInput = z.input<typeof confirmBookingSchema>;

export const declineBookingSchema = z.object({
  reason: z
    .string('INVALID')
    .trim()
    .max(200, 'TOO_LONG')
    .optional()
    .transform((v) => v || undefined),
});
export type DeclineBookingInput = z.input<typeof declineBookingSchema>;

/** A place, or the waitlist of a group that was full when the student asked. */
export type BookingKind = 'PLACE' | 'WAITLIST';

/** A request waiting for the desk. */
export interface DeskBooking {
  id: string;
  kind: BookingKind;
  fullName: string;
  /** E.164. */
  phone: string;
  group: { id: string; name: string };
  /** Places left in the group now (capacity minus students and held offers). */
  free: number;
  /** The student already has a place in the group, or waits for one. */
  already: 'ENROLLED' | 'WAITING' | null;
  createdAt: string;
  expiresAt: string;
}

export interface DeskBookings {
  items: DeskBooking[];
}

/** After a confirmation: the requests left, and the new group's clashing times as a warning. */
export interface BookingDecision extends DeskBookings {
  clashes: StudentClash[];
}

/** The signed-in student's open requests, across centers. */
export interface MyBooking {
  id: string;
  kind: BookingKind;
  center: { name: string; slug: string };
  group: { id: string; name: string; mode: GroupMode };
  createdAt: string;
  expiresAt: string;
}

export interface MyBookings {
  items: MyBooking[];
  /** The account has a confirmed phone, so the request form does not ask for one. */
  phoneKnown: boolean;
}
