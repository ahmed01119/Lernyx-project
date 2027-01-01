import type { RateLimit } from '../../../redis/rate-limiter.js';

// Shared by courses' classes and center groups' sessions.
export const JOINS: RateLimit = { name: 'live-join-user', limit: 20, windowSeconds: 60 };
export const HANDS: RateLimit = { name: 'live-hand-user', limit: 20, windowSeconds: 60 };

/** Seen this recently is still in the room: the worker looks every minute. */
export const IN_ROOM_MS = 150_000;
