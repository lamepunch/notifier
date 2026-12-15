import { Transient } from "stratal/di";
import { HttpException } from "stratal/errors";

import type {
  SteamAppDetailsResponse,
  SteamAppMetadata,
  SteamNewsApiItem,
  SteamNewsApiResponse,
  SteamNewsItem,
} from "@/types/steam";
import { extractFirstImageUrl } from "@/steam/bbcode";

const STEAM_NEWS_URL = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/";
const STEAM_APPDETAILS_URL = "https://store.steampowered.com/api/appdetails";
const STEAM_APP_URL_RE =
  /^(?:https?:\/\/)?(?:store\.steampowered\.com\/(?:(?:feeds\/)?news\/)?app|steamcommunity\.com\/app)\/(\d+)(?:[/?#].*)?$/i;

@Transient()
export class SteamPollingService {
  parseAppId(alias: string): number {
    let value = alias.trim();
    let match = value.match(STEAM_APP_URL_RE);
    let rawId = match ? match[1] : value;

    if (!/^\d+$/.test(rawId)) throw new HttpException(400, `Invalid Steam app id: ${alias}`);

    let appId = Number(rawId);

    if (!Number.isSafeInteger(appId) || appId <= 0)
      throw new HttpException(400, `Invalid Steam app id: ${alias}`);

    return appId;
  }

  async lookupApp(alias: string): Promise<SteamAppMetadata> {
    let appId = this.parseAppId(alias);
    let url = `https://store.steampowered.com/app/${appId}`;
    let params = new URLSearchParams({ appids: String(appId), filters: "basic" });
    let response = await fetch(`${STEAM_APPDETAILS_URL}?${params}`, {
      headers: { Accept: "application/json" },
    });

    if (response.ok) {
      let data = (await response.json()) as SteamAppDetailsResponse;
      let entry = data[String(appId)];

      if (entry?.success && entry.data) {
        let metadata: SteamAppMetadata = {
          id: appId,
          name: entry.data.name || `Steam App ${appId}`,
          url,
        };

        if (entry.data.header_image) metadata.headerImage = entry.data.header_image;

        return metadata;
      }
    }

    // Fall back to GetNewsForApp in case appdetails doesn't list this app.
    let newsParams = new URLSearchParams({
      appid: String(appId),
      count: "1",
      maxlength: "1",
      feeds: "steam_community_announcements",
    });
    let newsResponse = await fetch(`${STEAM_NEWS_URL}?${newsParams}`, {
      headers: { Accept: "application/json" },
    });

    if (newsResponse.ok) {
      let newsData = (await newsResponse.json()) as SteamNewsApiResponse;

      if (newsData.appnews?.appid === appId) return { id: appId, name: `Steam App ${appId}`, url };
    }

    if (!response.ok && response.status >= 500)
      throw new HttpException(502, `${STEAM_APPDETAILS_URL} failed: ${response.status}`);

    throw new HttpException(404, `No Steam app for ${appId}`);
  }

  /**
   * Fetch the 3 latest official Steam community announcements with full contents
   * (`maxlength=0`), sorted oldest-first so Discord notifications post in order.
   */
  async fetchNews(appId: number): Promise<SteamNewsItem[]> {
    let params = new URLSearchParams({
      appid: String(appId),
      count: "3",
      maxlength: "0",
      feeds: "steam_community_announcements",
    });
    let response = await fetch(`${STEAM_NEWS_URL}?${params}`, {
      headers: { Accept: "application/json" },
    });

    if (!response.ok)
      throw new Error(`Steam GetNewsForApp failed: ${response.status} ${await response.text()}`);

    let data = (await response.json()) as SteamNewsApiResponse;

    return this.itemsFromApi(appId, data.appnews?.newsitems ?? []);
  }

  /**
   * Normalize raw Steam API items for Discord notifications: drops incomplete
   * entries, resolves preview images and tags, and sorts oldest-first since
   * Steam returns newest-first.
   */
  private itemsFromApi(appId: number, items: SteamNewsApiItem[]): SteamNewsItem[] {
    return items
      .flatMap((item): SteamNewsItem[] => {
        if (!item.gid || !item.title || !item.url || typeof item.date !== "number") return [];

        let publishedAt = item.date * 1_000;

        if (!Number.isFinite(publishedAt) || publishedAt <= 0) return [];

        let contents = item.contents ?? "";
        let imageUrl = extractFirstImageUrl(contents);
        let record: SteamNewsItem = {
          gid: item.gid,
          appId,
          title: item.title,
          url: item.url,
          contents,
          published: new Date(publishedAt).toISOString(),
          publishedAt,
        };

        if (item.author) record.author = item.author;

        if (imageUrl) record.imageUrl = imageUrl;

        let tags = item.tags?.filter(
          (tag): tag is string => typeof tag === "string" && tag.length > 0,
        );

        if (tags && tags.length > 0) record.tags = tags;

        return [record];
      })
      .sort((a, b) => a.publishedAt - b.publishedAt);
  }
}
