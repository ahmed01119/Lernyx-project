import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { LessonWatchStats, VideoSettings } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** The workspace's video settings and lesson watch counts (M1.5b). */
@Injectable({ providedIn: 'root' })
export class TeachingApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  async videoSettings(): Promise<VideoSettings> {
    const url = `${this.base}/video-settings`;
    return (await firstValueFrom(this.http.get<{ data: VideoSettings }>(url))).data;
  }

  async saveVideoSettings(input: VideoSettings): Promise<VideoSettings> {
    const url = `${this.base}/video-settings`;
    return (await firstValueFrom(this.http.put<{ data: VideoSettings }>(url, input))).data;
  }

  async watchStats(courseId: string): Promise<LessonWatchStats[]> {
    const url = `${this.base}/courses/${encodeURIComponent(courseId)}/watch-stats`;
    return (await firstValueFrom(this.http.get<{ data: LessonWatchStats[] }>(url))).data;
  }
}
