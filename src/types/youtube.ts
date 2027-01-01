export interface YouTubeSubscription {
  id: string;
  name: string;
  url: string;
  active: boolean;
  icon?: string;
  channel?: string;
  lastSubscribedAt?: string;
  lastVerifiedAt?: string;
  polling?: boolean;
  pollingMembers?: boolean;
}

export type YouTubeLiveBroadcastContent = "none" | "upcoming" | "live";

export interface YouTubeLiveStreamingDetails {
  scheduledStartTime?: string;
  actualStartTime?: string;
  actualEndTime?: string;
}

export interface YouTubeVideo {
  videoId: string;
  title: string;
  channelId: string;
  channelName: string;
  published: string;
  updated: string;
  videoUrl: string;
  membersOnly?: boolean;
  liveBroadcastContent?: YouTubeLiveBroadcastContent;
  scheduledStartTime?: string;
  actualStartTime?: string;
  actualEndTime?: string;
}

export interface YouTubeFeedEntry {
  "yt:videoId"?: string;
  "yt:channelId"?: string;
  title?: string;
  published?: string;
  updated?: string;
  author?: { name?: string };
}

export interface YouTubeFeed {
  feed?: { entry?: YouTubeFeedEntry | YouTubeFeedEntry[] };
}

export interface WebSubJob {
  channelId: string;
}

export interface YouTubePlaylistItem {
  snippet?: {
    title?: string;
    channelId?: string;
    channelTitle?: string;
    publishedAt?: string;
    resourceId?: { videoId?: string };
  };
  contentDetails?: {
    videoId?: string;
    videoPublishedAt?: string;
  };
}

export interface YouTubePlaylistItemsResponse {
  items?: YouTubePlaylistItem[];
}

export interface YouTubeVideoListResponse {
  items?: {
    id?: string;
    snippet?: YouTubePlaylistItem["snippet"] & {
      liveBroadcastContent?: YouTubeLiveBroadcastContent;
    };
    liveStreamingDetails?: YouTubeLiveStreamingDetails;
  }[];
}

export interface YouTubeTarget {
  id?: string;
  handle?: string;
}

export interface YouTubeChannelThumbnails {
  default?: { url?: string };
  medium?: { url?: string };
  high?: { url?: string };
}

export interface YouTubeChannelSnippet {
  title?: string;
  customUrl?: string;
  thumbnails?: YouTubeChannelThumbnails;
}

export interface YouTubeChannelListItem {
  id?: string;
  snippet?: YouTubeChannelSnippet;
}

export interface YouTubeChannelListResponse {
  items?: YouTubeChannelListItem[];
}
