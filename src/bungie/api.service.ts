import type { StratalEnv } from "stratal";
import { DI_TOKENS, Transient, inject } from "stratal/di";
import { HttpException } from "stratal/errors";

import type {
  BungieFeedMetadata,
  BungieNewsApiItem,
  BungieNewsApiResponse,
  BungieNewsItem,
} from "@/types/bungie";

const BUNGIE_ORIGIN = "https://www.bungie.net";
const BUNGIE_NEWS_API_URL = `${BUNGIE_ORIGIN}/Platform/Content/Rss/NewsArticles/0/`;
const BUNGIE_NEWS_PAGE_URL = `${BUNGIE_ORIGIN}/7/en/News`;
const FEED_ID_RE = /^[a-z0-9-]+$/;

@Transient()
export class BungieApiService {
  constructor(@inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv) {}

  parseFeedId(alias: string): string {
    let feedId = alias.trim().toLowerCase();

    if (!FEED_ID_RE.test(feedId))
      throw new HttpException(400, `Invalid Bungie feed id: ${alias}`);

    return feedId;
  }

  buildMetadata(alias: string): BungieFeedMetadata {
    let id = this.parseFeedId(alias);
    let label = `Bungie.net ${id.charAt(0).toUpperCase()}${id.slice(1)} News`;

    if (id === "news") label = "Bungie.net News";

    return {
      id,
      name: label,
      url: BUNGIE_NEWS_PAGE_URL,
    };
  }

  /**
   * Fetch the latest Bungie.net news articles with full HTML body. Uses the
   * unfiltered feed for `feedId === "news"`, otherwise passes `categoryfilter`.
   * Sorted oldest-first so Discord notifications post in order.
   */
  async fetchNews(feedId: string): Promise<BungieNewsItem[]> {
    let params = new URLSearchParams({ includebody: "true" });

    if (feedId !== "news") params.set("categoryfilter", feedId);

    let response = await fetch(`${BUNGIE_NEWS_API_URL}?${params}`, {
      headers: {
        Accept: "application/json",
        "X-API-Key": this.env.BUNGIE_API_KEY,
      },
    });

    if (!response.ok)
      throw new Error(`Bungie news API failed: ${response.status} ${await response.text()}`);

    let data = (await response.json()) as BungieNewsApiResponse;

    if (data.ErrorCode !== 1)
      throw new Error(
        `Bungie news API returned error ${data.ErrorCode ?? "unknown"}: ${data.ErrorStatus ?? data.Message ?? "unknown error"}`,
      );

    return this.itemsFromApi(data.Response?.NewsArticles ?? []);
  }

  private itemsFromApi(items: BungieNewsApiItem[]): BungieNewsItem[] {
    return items
      .flatMap((item): BungieNewsItem[] => {
        if (!item.UniqueIdentifier || !item.Title || !item.Link || !item.PubDate) return [];

        let publishedAt = Date.parse(item.PubDate);

        if (!Number.isFinite(publishedAt) || publishedAt <= 0) return [];

        let url = item.Link;

        if (!item.Link.startsWith("http"))
          if (item.Link.startsWith("/")) url = `${BUNGIE_ORIGIN}${item.Link}`;
          else url = `${BUNGIE_ORIGIN}/${item.Link}`;

        let imageUrl = item.ImagePath || item.OptionalMobileImagePath;
        let record: BungieNewsItem = {
          id: item.UniqueIdentifier,
          title: item.Title,
          url,
          contents: item.HtmlContent ?? "",
          published: new Date(publishedAt).toISOString(),
          publishedAt,
        };

        if (item.Description?.trim()) record.description = item.Description.trim();

        if (imageUrl) record.imageUrl = imageUrl;

        return [record];
      })
      .sort((a, b) => a.publishedAt - b.publishedAt);
  }
}
