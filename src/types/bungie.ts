import type { NewsArticle, NewsSubscription } from "@/types/news";

export type BungieSubscription = NewsSubscription<string>;

export interface BungieFeedMetadata {
  id: string;
  name: string;
  url: string;
}

export interface BungiePollJob {
  feedId: string;
}

export type BungieNewsItem = NewsArticle;

export interface BungieNewsApiItem {
  Title?: string;
  Link?: string;
  PubDate?: string;
  UniqueIdentifier?: string;
  Description?: string;
  HtmlContent?: string;
  ImagePath?: string;
  OptionalMobileImagePath?: string;
}

export interface BungieNewsApiResponse {
  ErrorCode?: number;
  ErrorStatus?: string;
  Message?: string;
  Response?: {
    CurrentPaginationToken?: number;
    NextPaginationToken?: number;
    ResultCountThisPage?: number;
    NewsArticles?: BungieNewsApiItem[];
  };
}
