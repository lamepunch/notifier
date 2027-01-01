import { DI_TOKENS, Transient, inject } from "stratal/di";
import type { StratalEnv } from "stratal";
import { HttpException } from "stratal/errors";

import type {
  YouTubeChannelListResponse,
  YouTubePlaylistItem,
  YouTubePlaylistItemsResponse,
  YouTubeSubscription,
  YouTubeTarget,
  YouTubeVideo,
  YouTubeVideoListResponse,
} from "@/types/youtube";

export const YOUTUBE_CHANNEL_ID_RE = /^UC[\w-]{22}$/;

const YOUTUBE_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels";
const YOUTUBE_PLAYLIST_ITEMS_URL = "https://www.googleapis.com/youtube/v3/playlistItems";
const YOUTUBE_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";

@Transient()
export class YouTubeApiService {
  constructor(@inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv) {}

  async lookupChannel(alias: string): Promise<YouTubeSubscription> {
    if (!this.env.YOUTUBE_TOKEN) throw new HttpException(500, "YOUTUBE_TOKEN is not set");

    let target = parseYouTubeAlias(alias);
    let params = new URLSearchParams({ part: "snippet", key: this.env.YOUTUBE_TOKEN });

    if (target.id) params.set("id", target.id);
    else if (target.handle) params.set("forHandle", target.handle);

    let url = `${YOUTUBE_CHANNELS_URL}?${params}`;
    let response = await fetch(url, { headers: { Accept: "application/json" } });

    if (!response.ok) {
      let body = await response.text();

      throw new HttpException(
        502,
        `${YOUTUBE_CHANNELS_URL} failed: ${response.status} ${body.slice(0, 200)}`,
      );
    }

    let item = ((await response.json()) as YouTubeChannelListResponse).items?.[0];

    if (!item?.id || !item.snippet) throw new HttpException(404, `No YouTube channel for ${alias}`);

    let customUrl = item.snippet.customUrl;
    let channelUrl = `https://www.youtube.com/channel/${item.id}`;

    if (customUrl)
      channelUrl = customUrl.startsWith("http")
        ? customUrl
        : `https://www.youtube.com/${customUrl.replace(/^\//, "")}`;

    let record: YouTubeSubscription = {
      id: item.id,
      name: item.snippet.title || target.handle || item.id,
      url: channelUrl,
      active: true,
    };
    let icon =
      item.snippet.thumbnails?.high?.url ||
      item.snippet.thumbnails?.medium?.url ||
      item.snippet.thumbnails?.default?.url;

    if (icon) record.icon = icon;

    return record;
  }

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
      part: "snippet,liveStreamingDetails",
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
    let video =
      this.videosFromPlaylistItems([
        { snippet: item.snippet, contentDetails: { videoId: item.id } },
      ])[0] ?? null;

    if (!video) return null;

    let liveBroadcastContent = item.snippet?.liveBroadcastContent;
    let liveDetails = item.liveStreamingDetails;

    if (liveBroadcastContent) video.liveBroadcastContent = liveBroadcastContent;

    if (liveDetails?.scheduledStartTime) video.scheduledStartTime = liveDetails.scheduledStartTime;

    if (liveDetails?.actualStartTime) video.actualStartTime = liveDetails.actualStartTime;

    if (liveDetails?.actualEndTime) video.actualEndTime = liveDetails.actualEndTime;

    return video;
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

function parseYouTubeAlias(alias: string): YouTubeTarget {
  let value = alias.trim();

  if (YOUTUBE_CHANNEL_ID_RE.test(value)) return { id: value };

  value = value.replace(/^https?:\/\//i, "").replace(/^(www\.|m\.)?youtube\.com\//i, "");
  let channel = value.match(/^channel\/(UC[\w-]{22})/);

  if (channel) return { id: channel[1] };

  value = value.replace(/^@/, "").replace(/[/?#].*$/, "");

  if (YOUTUBE_CHANNEL_ID_RE.test(value)) return { id: value };

  if (!value) throw new HttpException(400, `Invalid YouTube alias: ${alias}`);

  return { handle: value };
}
