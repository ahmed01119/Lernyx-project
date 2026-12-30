import type { LiveTicket } from '@edu/shared';

/** The meeting server that carries sound and picture (M7.1, D108): LiveKit. */
export const LIVE_ROOMS = Symbol('LIVE_ROOMS');

export interface Seat {
  /** One seat per identity: joining again elsewhere closes the earlier one. */
  identity: string;
  name: string;
  /** Hosts show their camera, microphone and screen; the rest listen until let to speak. */
  host: boolean;
}

/** Someone in a room now. */
export interface RoomPerson {
  identity: string;
  /** This connection; a new one each time they come in. */
  session: string;
  joinedAt: Date;
  host: boolean;
}

/**
 * Methods throw `LIVE_NOT_READY` when no server is set up, and `LIVE_UNAVAILABLE` when it does not
 * answer. What a person may do is set here only: nobody changes it from the browser.
 */
export interface LiveRooms {
  readonly ready: boolean;
  /** Opens the room; does nothing if it is open. */
  open(room: string): Promise<void>;
  /** Closes the room and sends everyone out; does nothing if it is closed. */
  close(room: string): Promise<void>;
  /** Who is in the room; nobody when it is closed. */
  people(room: string): Promise<RoomPerson[]>;
  ticket(room: string, seat: Seat): Promise<LiveTicket>;
  /**
   * Lets a listener speak, or stops them, and lowers their hand. False when they are not in the
   * room, or are a host.
   */
  setSpeaker(room: string, identity: string, allowed: boolean): Promise<boolean>;
  /** Raises or lowers a listener's hand. False when they are not in the room. */
  setHand(room: string, identity: string, up: boolean): Promise<boolean>;
  /** Shows everyone that this host's browser records the class, or no longer does (M7.3). */
  setRecording(room: string, identity: string, on: boolean): Promise<boolean>;
}

/** The room of a class. */
export const roomOf = (lessonId: string): string => `live-${lessonId}`;

/** A seat of the team listening in as students do, beside the same person's host seat. */
export const previewIdentity = (userId: string): string => `${userId}:preview`;

/** Students among the people in a room: neither hosts nor the team listening in. */
export const isStudentSeat = (person: RoomPerson): boolean =>
  !person.host && !person.identity.includes(':');
