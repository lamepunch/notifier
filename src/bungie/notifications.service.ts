import { Transient, inject } from "stratal/di";

import { BungieApiService } from "@/bungie/api.service";
import { BungieSubscriptionRepository } from "@/bungie/subscription.repository";
import { NewsAiService, newsCategoryClassifier } from "@/news/ai.service";
import { NewsNotificationService } from "@/news/notifications.service";
import type { BungieNewsItem, BungieSubscription } from "@/types/bungie";
import { NEWS_CATEGORY_LABELS, type NewsCategory, type NewsClassifier } from "@/types/news";

const BUNGIE_EMBED_COLOR = 0x20_a8_d8;
const BUNGIE_ORIGIN = "https://www.bungie.net";
const DEFAULT_BUNGIE_POST_TYPE = "Bungie.net News";

const BUNGIE_GAME_LABELS: Readonly<Record<string, string>> = {
  destiny: "Destiny 2",
  marathon: "Marathon",
  bungie: "Bungie",
};

const bungieGameClassifier: NewsClassifier = {
  key: "game",
  instructions: "Identify which Bungie game or topic this news article is primarily about.",
  criteria: {
    destiny: "Destiny 2, Guardians, Crucible, raids, seasons, TWID, or Destiny updates.",
    marathon: "Marathon, Tau Ceti, Runners, Symbiosis, Evolved, or Marathon updates.",
    bungie: "Studio-wide Bungie announcements, careers, charity, or posts not specific to one game.",
  },
};

@Transient()
export class BungieNotificationService {
  constructor(
    @inject(BungieApiService) private readonly api: BungieApiService,
    @inject(NewsAiService) private readonly ai: NewsAiService,
    @inject(NewsNotificationService) private readonly news: NewsNotificationService,
    @inject(BungieSubscriptionRepository)
    private readonly subscriptions: BungieSubscriptionRepository,
  ) {}

  poll(feedId: string): Promise<void> {
    return this.news.pollFeed(
      feedId,
      this.subscriptions,
      (id) => this.api.fetchNews(id),
      (item, sub) => this.notifyIfNewBungieNews(item, sub),
    );
  }

  private async notifyIfNewBungieNews(item: BungieNewsItem, sub: BungieSubscription): Promise<void> {
    await this.news.notifyIfNewNews(item, sub, this.subscriptions, {
      presentation: {
        provider: "bungie",
        sourceLabel: "Bungie.net",
        defaultPostType: DEFAULT_BUNGIE_POST_TYPE,
        embedColor: BUNGIE_EMBED_COLOR,
        content: (classifications) => {
          let gameLabel: string | undefined;

          if (classifications.game) gameLabel = BUNGIE_GAME_LABELS[classifications.game];

          if (gameLabel) return `:newspaper: New **${gameLabel}** news from Bungie.net!`;

          return `:newspaper: New **${sub.name}**!`;
        },
        authorName: (classifications) => {
          let gameLabel: string | undefined;

          if (classifications.game) gameLabel = BUNGIE_GAME_LABELS[classifications.game];

          let categoryLabel = NEWS_CATEGORY_LABELS[classifications.category as NewsCategory];

          if (gameLabel && categoryLabel) return `${gameLabel} • ${categoryLabel}`;

          return categoryLabel ?? gameLabel ?? DEFAULT_BUNGIE_POST_TYPE;
        },
        fallbackDescription: item.description,
      },
      formatMarkdown: (raw) =>
        this.ai.toMarkdown(raw, {
          hostname: BUNGIE_ORIGIN,
          logContext: { provider: "bungie", subId: sub.id, itemId: item.id },
        }),
      classifiers: [newsCategoryClassifier, bungieGameClassifier],
      sourceUrl: sub.url,
    });
  }
}
