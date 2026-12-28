import { Transient, inject } from "stratal/di";

import { newsCategoryClassifier } from "@/news/ai.service";
import { NewsNotificationService } from "@/news/notifications.service";
import { SteamApiService } from "@/steam/api.service";
import { extractEmbeddedLinks, formatSteamMarkdown } from "@/steam/bbcode";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";
import type { NewsArticle, NewsClassifier } from "@/types/news";
import type { SteamNewsItem, SteamSubscription } from "@/types/steam";

const STEAM_EMBED_COLOR = 6_734_068;
const DEFAULT_STEAM_POST_TYPE = "Steam News";

@Transient()
export class SteamNotificationService {
  constructor(
    @inject(SteamApiService) private readonly api: SteamApiService,
    @inject(NewsNotificationService) private readonly news: NewsNotificationService,
    @inject(SteamSubscriptionRepository)
    private readonly subscriptions: SteamSubscriptionRepository,
  ) {}

  poll(appId: number): Promise<void> {
    return this.news.pollFeed(
      appId,
      this.subscriptions,
      (id) => this.api.fetchNews(id),
      (item, sub) => this.notifyIfNewSteamNews(item, sub),
    );
  }

  private async notifyIfNewSteamNews(item: SteamNewsItem, sub: SteamSubscription): Promise<void> {
    let article: NewsArticle = {
      id: item.gid,
      title: item.title,
      url: item.url,
      contents: item.contents,
      published: item.published,
      publishedAt: item.publishedAt,
    };

    if (item.imageUrl) article.imageUrl = item.imageUrl;

    if (item.author) article.author = item.author;

    let categoryClassifier: NewsClassifier = {
      ...newsCategoryClassifier,
      fastPath: () => {
        if (item.tags?.includes("patchnotes")) return "patch_notes";

        return undefined;
      },
    };

    await this.news.notifyIfNewNews(article, sub, this.subscriptions, {
      presentation: {
        provider: "steam",
        sourceLabel: "Steam",
        defaultPostType: DEFAULT_STEAM_POST_TYPE,
        embedColor: STEAM_EMBED_COLOR,
        content: () => `:newspaper: New Steam news for **${sub.name}**!`,
      },
      formatMarkdown: formatSteamMarkdown,
      classifiers: [categoryClassifier],
      extraLinks: extractEmbeddedLinks(item.contents),
      gameName: sub.name,
      sourceUrl: sub.url,
    });
  }
}
