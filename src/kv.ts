export const KICK_PREFIX = "kick:";
export const YOUTUBE_PREFIX = "youtube:";
export const YOUTUBE_VIDEO_SENT_PREFIX = "youtube_video_sent:";
export const YOUTUBE_VIDEO_UPCOMING_SENT_PREFIX = "youtube_video_upcoming_sent:";
export const STEAM_PREFIX = "steam:";
export const STEAM_NEWS_SENT_PREFIX = "steam_news_sent:";
export const BUNGIE_PREFIX = "bungie:";
export const BUNGIE_NEWS_SENT_PREFIX = "bungie_news_sent:";
export const CHANNEL_PREFIX = "channel:";

export function youtubeVideoSentKey(videoId: string): string {
  return `${YOUTUBE_VIDEO_SENT_PREFIX}${videoId}`;
}

export function youtubeVideoUpcomingSentKey(videoId: string): string {
  return `${YOUTUBE_VIDEO_UPCOMING_SENT_PREFIX}${videoId}`;
}

export function steamNewsSentKey(appId: number, gid: string): string {
  return `${STEAM_NEWS_SENT_PREFIX}${appId}:${gid}`;
}

export function bungieNewsSentKey(feedId: string, articleId: string): string {
  return `${BUNGIE_NEWS_SENT_PREFIX}${feedId}:${articleId}`;
}
