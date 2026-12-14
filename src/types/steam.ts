export interface SteamSubscription {
  id: number;
  name: string;
  url: string;
  active: boolean;
  channel: string;
  headerImage?: string;
  summarize?: boolean;
  createdAt: string;
}

export interface SteamAppMetadata {
  id: number;
  name: string;
  url: string;
  headerImage?: string;
}

export interface SteamNewsItem {
  gid: string;
  appId: number;
  title: string;
  url: string;
  author?: string;
  contents: string;
  published: string;
  publishedAt: number;
  imageUrl?: string;
  tags?: string[];
}

export interface SteamPollJob {
  appId: number;
}

export interface SteamNewsApiItem {
  gid?: string;
  title?: string;
  url?: string;
  is_external_url?: boolean;
  author?: string;
  contents?: string;
  feedlabel?: string;
  date?: number;
  feedname?: string;
  feed_type?: number;
  appid?: number;
  tags?: string[];
}

export interface SteamNewsApiResponse {
  appnews?: {
    appid?: number;
    newsitems?: SteamNewsApiItem[];
    count?: number;
  };
}

export interface SteamAppDetailsEntry {
  success?: boolean;
  data?: {
    name?: string;
    steam_appid?: number;
    header_image?: string;
  };
}

export type SteamAppDetailsResponse = Record<string, SteamAppDetailsEntry | undefined>;
