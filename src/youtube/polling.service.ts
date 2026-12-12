import { DI_TOKENS, Transient, inject } from "stratal/di";
import type { StratalEnv } from "stratal";

import type {
  YouTubePlaylistItem,
  YouTubePlaylistItemsResponse,
  YouTubeVideo,
  YouTubeVideoListResponse,
} from "@/types/youtube";

const YOUTUBE_PLAYLIST_ITEMS_URL = "https://www.googleapis.com/youtube/v3/playlistItems";
const YOUTUBE_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";

@Transient()
export class YouTubePollingService {
  constructor(@inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv) {}

  fetchUploadsPlaylistVideos(channelId: string): Promise<YouTubeVideo[]> {
    return this.fetchPlaylistVideos(`UU${channelId.slice(2)}`);
  }

  /** Fetch recent members-only long-form videos (`UUMF` system playlist). */
  fetchMembersOnlyPlaylistVideos(channelId: string): Promise<YouTubeVideo[]> {
    return this.fetchPlaylistVideos(`UUMF${channelId.slice(2)}`, {
      membersOnly: true,
      allowNotFound: true,
    });
  }

  private async fetchPlaylistVideos(
    playlistId: string,
    options: { membersOnly?: boolean; allowNotFound?: boolean } = {},
  ): Promise<YouTubeVideo[]> {
    if (!this.env.YOUTUBE_TOKEN) throw new Error("YOUTUBE_TOKEN is not set");

    let params = new URLSearchParams({
      part: "snippet,contentDetails",
      maxResults: "3",
      playlistId,
      key: this.env.YOUTUBE_TOKEN,
    });
    let response = await fetch(`${YOUTUBE_PLAYLIST_ITEMS_URL}?${params}`, {
      headers: { Accept: "application/json" },
    });

    if (options.allowNotFound && response.status === 404) return [];

    if (!response.ok)
      throw new Error(
        `YouTube playlistItems.list failed: ${response.status} ${await response.text()}`,
      );

    let data = (await response.json()) as YouTubePlaylistItemsResponse;

    return this.videosFromPlaylistItems(data.items ?? [], options.membersOnly);
  }

  /** Look up one video by id; null when YouTube doesn't know it. */
  async fetchVideo(videoId: string): Promise<YouTubeVideo | null> {
    if (!this.env.YOUTUBE_TOKEN) throw new Error("YOUTUBE_TOKEN is not set");

    let params = new URLSearchParams({
      part: "snippet",
      id: videoId,
      key: this.env.YOUTUBE_TOKEN,
    });

    let response = await fetch(`${YOUTUBE_VIDEOS_URL}?${params}`, {
      headers: { Accept: "application/json" },
    });

    if (!response.ok)
      throw new Error(`YouTube videos.list failed: ${response.status} ${await response.text()}`);

    let item = ((await response.json()) as YouTubeVideoListResponse).items?.[0];

    if (!item?.id) return null;

    // videos.list snippets match playlistItems snippets for the fields we read.
    return (
      this.videosFromPlaylistItems([
        { snippet: item.snippet, contentDetails: { videoId: item.id } },
      ])[0] ?? null
    );
  }

  private videosFromPlaylistItems(
    items: YouTubePlaylistItem[],
    membersOnly = false,
  ): YouTubeVideo[] {
    return items.flatMap((item) => {
      let videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
      let title = item.snippet?.title;
      let channelId = item.snippet?.channelId;
      // On `UUMF`, `contentDetails.videoPublishedAt` can be the earlier upload date
      // while `snippet.publishedAt` is when the video entered the members-only playlist.
      let published = membersOnly
        ? (item.snippet?.publishedAt ?? item.contentDetails?.videoPublishedAt ?? "")
        : (item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt ?? "");

      if (!videoId || !title || !channelId) return [];

      return [
        {
          videoId,
          title,
          channelId,
          published,
          updated: published,
          channelName: item.snippet?.channelTitle ?? "YouTube",
          videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
          ...(membersOnly ? { membersOnly: true } : {}),
        },
      ];
    });
  }
}
