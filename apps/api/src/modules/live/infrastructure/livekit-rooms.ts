import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { LIVE_HOST_ROLE, type LiveTicket } from '@edu/shared';
import {
  AccessToken,
  ParticipantInfo_State,
  RoomServiceClient,
  TrackSource,
} from 'livekit-server-sdk';
import { AppError } from '../../../common/errors/app-error.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import type { LiveRooms, RoomPerson, Seat } from '../application/live-rooms.port.js';

/** A ticket is used right away; the server renews it for people already in the room. */
const TICKET_SECONDS = 5 * 60;
/** An empty room closes by itself after this long; the next to join opens it again. */
const EMPTY_SECONDS = 10 * 60;

/** Live rooms on LiveKit: LiveKit Cloud on servers, `livekit-server --dev` on a developer's machine. */
@Injectable()
export class LiveKitRooms implements LiveRooms {
  private readonly logger = new Logger(LiveKitRooms.name);
  private readonly server: { url: string; key: string; secret: string } | null;
  private readonly client: RoomServiceClient | null;

  constructor(@Inject(ENV) env: Env) {
    this.server = env.LIVEKIT_URL
      ? { url: env.LIVEKIT_URL, key: env.LIVEKIT_API_KEY!, secret: env.LIVEKIT_API_SECRET! }
      : null;
    this.client = this.server
      ? new RoomServiceClient(
          this.server.url.replace(/^ws/, 'http'),
          this.server.key,
          this.server.secret,
        )
      : null;
  }

  get ready(): boolean {
    return this.server !== null;
  }

  async open(room: string): Promise<void> {
    await this.call((c) =>
      c.createRoom({ name: room, emptyTimeout: EMPTY_SECONDS, departureTimeout: EMPTY_SECONDS }),
    );
  }

  async close(room: string): Promise<void> {
    await this.call((c) => c.deleteRoom(room));
  }

  async people(room: string): Promise<RoomPerson[]> {
    const found = (await this.call((c) => c.listParticipants(room))) ?? [];
    return found
      .filter((p) => p.state !== ParticipantInfo_State.DISCONNECTED)
      .map((p) => ({
        identity: p.identity,
        session: p.sid,
        joinedAt: new Date(Number(p.joinedAtMs) || Number(p.joinedAt) * 1000),
        host: p.attributes['role'] === LIVE_HOST_ROLE,
      }));
  }

  async ticket(room: string, seat: Seat): Promise<LiveTicket> {
    if (!this.server) throw notReady();
    const token = new AccessToken(this.server.key, this.server.secret, {
      identity: seat.identity,
      name: seat.name,
      ttl: TICKET_SECONDS,
      attributes: seat.host ? { role: LIVE_HOST_ROLE } : {},
    });
    token.addGrant({
      roomJoin: true,
      room,
      canSubscribe: true,
      canPublish: seat.host,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    return { url: this.server.url, token: await token.toJwt() };
  }

  async setSpeaker(room: string, identity: string, allowed: boolean): Promise<boolean> {
    const person = await this.call((c) => c.getParticipant(room, identity));
    if (!person || person.attributes['role'] === LIVE_HOST_ROLE) return false;
    // Taking the permission away also stops the microphone.
    const updated = await this.call((c) =>
      c.updateParticipant(room, identity, {
        attributes: { hand: '' },
        permission: {
          canSubscribe: true,
          canPublish: allowed,
          canPublishSources: [TrackSource.MICROPHONE],
          canPublishData: false,
          canUpdateMetadata: false,
        },
      }),
    );
    return updated !== null;
  }

  async setHand(room: string, identity: string, up: boolean): Promise<boolean> {
    const updated = await this.call((c) =>
      c.updateParticipant(room, identity, { attributes: { hand: up ? '1' : '' } }),
    );
    return updated !== null;
  }

  async setRecording(room: string, identity: string, on: boolean): Promise<boolean> {
    const updated = await this.call((c) =>
      c.updateParticipant(room, identity, { attributes: { recording: on ? '1' : '' } }),
    );
    return updated !== null;
  }

  /** Null when the room or the person is not there. */
  private async call<T>(run: (client: RoomServiceClient) => Promise<T>): Promise<T | null> {
    if (!this.client) throw notReady();
    try {
      return await run(this.client);
    } catch (error) {
      if ((error as { code?: string }).code === 'not_found') return null;
      this.logger.error(`LiveKit did not answer as expected: ${String(error)}`);
      throw new AppError('LIVE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE);
    }
  }
}

const notReady = () => new AppError('LIVE_NOT_READY', HttpStatus.CONFLICT);
