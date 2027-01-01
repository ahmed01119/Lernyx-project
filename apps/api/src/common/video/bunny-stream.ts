import { createHmac } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Env } from '../../config/env.js';

const API = 'https://video.bunnycdn.com';
const ANSWER_MS = 30_000;
/** An upload that stands still this long is given up. */
const STALLED_MS = 120_000;

/** https://bunny.net/docs/reference/video_createvideo (the webhook's numbers are others). */
const FINISHED = 4;
const BROKEN = [5, 6];

export interface BunnyVideo {
  state: 'WORKING' | 'FINISHED' | 'BROKEN';
  lengthSeconds: number;
  /** Of the file it received; null when it does not say. */
  sha256: string | null;
}

export interface BunnySettings {
  libraryId: string;
  apiKey: string;
  /** The library's own host name, where videos play from. */
  host: string;
  tokenKey: string;
  api?: string;
}

/** Bunny Stream (D18): takes a video file, makes the qualities, and sends them to viewers. */
export class BunnyStream {
  constructor(private readonly settings: BunnySettings) {}

  /** A place for a video. Its title is our own id: no name of a person or a lesson goes there. */
  async create(title: string): Promise<string> {
    const answer = await this.call('POST', '', { title });
    const { guid } = (await answer.json()) as { guid: string };
    return guid;
  }

  async upload(id: string, bytes: AsyncIterable<Uint8Array>, size: number): Promise<void> {
    const url = new URL(this.urlOf(`/${id}`));
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    // Not `fetch`: it sends a stream without saying its length.
    const req = send(url, {
      method: 'PUT',
      headers: {
        AccessKey: this.settings.apiKey,
        'Content-Type': 'application/octet-stream',
        'Content-Length': size,
      },
      timeout: STALLED_MS,
    });
    req.on('timeout', () => req.destroy(new Error('Bunny Stream: the upload stood still')));
    const status = new Promise<number>((done, fail) => {
      req.on('error', fail);
      req.on('response', (res) => {
        res.resume();
        done(res.statusCode ?? 0);
      });
    });
    const [code] = await Promise.all([status, pipeline(Readable.from(bytes), req)]);
    if (code !== 200) throw new Error(`Bunny Stream: upload answered ${code}`);
  }

  /** Null when there is no such video. */
  async find(id: string): Promise<BunnyVideo | null> {
    const answer = await this.call('GET', `/${id}`, undefined, [404]);
    if (answer.status === 404) return null;
    const video = (await answer.json()) as {
      status: number;
      length: number;
      originalHash?: string | null;
    };
    return {
      state:
        video.status === FINISHED
          ? 'FINISHED'
          : BROKEN.includes(video.status)
            ? 'BROKEN'
            : 'WORKING',
      lengthSeconds: video.length,
      sha256: video.originalHash?.toLowerCase() || null,
    };
  }

  /** Nothing happens if it is already gone. */
  async remove(id: string): Promise<void> {
    await this.call('DELETE', `/${id}`, undefined, [404]);
  }

  /** The playlist's address. Its token is part of the path, so each piece of the video opens too. */
  playUrl(id: string, ttlSeconds: number, now = Date.now()): string {
    const expires = Math.floor(now / 1000) + ttlSeconds;
    return signedFolderUrl(
      `https://${this.settings.host}`,
      `/${id}/`,
      'playlist.m3u8',
      this.settings.tokenKey,
      expires,
    );
  }

  private urlOf(path: string): string {
    return `${this.settings.api ?? API}/library/${this.settings.libraryId}/videos${path}`;
  }

  private async call(
    method: string,
    path: string,
    body?: unknown,
    alsoFine: number[] = [],
  ): Promise<Response> {
    const answer = await fetch(this.urlOf(path), {
      method,
      headers: {
        AccessKey: this.settings.apiKey,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    if (!answer.ok && !alsoFine.includes(answer.status)) {
      throw new Error(`Bunny Stream: ${method} answered ${answer.status}`);
    }
    return answer;
  }
}

/**
 * A signed address for everything in a folder, as Bunny's own code makes it
 * (github.com/BunnyWay/BunnyCDN.TokenAuthentication): the spec compares with its examples.
 */
export function signedFolderUrl(
  origin: string,
  folder: string,
  file: string,
  key: string,
  expires: number,
): string {
  const token = createHmac('sha256', key)
    .update(`${folder}${expires}token_path=${folder}`)
    .digest('base64url');
  return (
    `${origin}/bcdn_token=HS256-${token}&token_path=${encodeURIComponent(folder)}` +
    `&expires=${expires}${folder}${file}`
  );
}

export const BUNNY_STREAM = Symbol('BUNNY_STREAM');

/** Null: videos play from our own files. */
export function bunnyStreamFromEnv(env: Env): BunnyStream | null {
  if (!env.BUNNY_STREAM_LIBRARY_ID) return null;
  return new BunnyStream({
    libraryId: env.BUNNY_STREAM_LIBRARY_ID,
    apiKey: env.BUNNY_STREAM_API_KEY!,
    host: env.BUNNY_STREAM_HOST!,
    tokenKey: env.BUNNY_STREAM_TOKEN_KEY!,
  });
}
