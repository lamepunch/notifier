import {
  ButtonStyle,
  ComponentType,
  type RESTPostAPIChannelMessageJSONBody,
} from "discord-api-types/v10";
import { Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";

import { DiscordService } from "@/discord/discord.service";
import { NewsAiService } from "@/news/ai.service";
import type { NewsSubscriptionRepository } from "@/news/subscription.repository";
import {
  NEWS_CATEGORY_LABELS,
  type NewsActionButton,
  type NewsArticle,
  type NewsCategory,
  type NewsNotificationOptions,
  type NewsSubscription,
} from "@/types/news";

const MAX_EMBED_TITLE_CHARS = 256;
const MAX_EMBED_DESCRIPTION_CHARS = 4_096;

@Transient()
export class NewsNotificationService {
  constructor(
    @inject(NewsAiService) private readonly ai: NewsAiService,
    @inject(DiscordService) private readonly discord: DiscordService,
    @inject(LOGGER_TOKENS.LoggerService) private readonly logger: LoggerService,
  ) {}

  /**
   * Fetch and process all items for an active news subscription.
   */
  async pollFeed<TId extends string | number, TSub extends NewsSubscription<TId>, TItem>(
    id: TId,
    subscriptions: NewsSubscriptionRepository<TId, TSub>,
    fetchNews: (id: TId) => Promise<TItem[]>,
    notify: (item: TItem, sub: TSub) => Promise<void>,
  ): Promise<void> {
    let sub = await subscriptions.get(id);

    if (!sub?.active) return;

    for (let item of await fetchNews(id)) await notify(item, sub);
  }

  /**
   * Post a news article to Discord if the subscription is active, the article
   * is newer than the subscription, and it hasn't been sent yet. Only marks the
   * article as sent after Discord accepts the message so failed sends retry.
   */
  async notifyIfNewNews<TId extends string | number, TSub extends NewsSubscription<TId>>(
    item: NewsArticle,
    sub: TSub,
    subscriptions: NewsSubscriptionRepository<TId, TSub>,
    options: NewsNotificationOptions,
  ): Promise<void> {
    let { presentation } = options;
    let createdAtMs = Date.parse(sub.createdAt);
    let isAfterCreated = Number.isFinite(createdAtMs) && item.publishedAt > createdAtMs;
    let hasAlreadySent = false;

    if (sub.active && isAfterCreated)
      hasAlreadySent = await subscriptions.hasSentNews(sub.id, item.id);

    let isAccepted = sub.active && isAfterCreated && !hasAlreadySent;
    let logContext = {
      provider: presentation.provider,
      subId: sub.id,
      itemId: item.id,
    };

    let statusMessage = "News article skipped";

    if (isAccepted) statusMessage = "News article accepted, sending notification";

    this.logger.info(statusMessage, {
      ...logContext,
      published: item.published,
      createdAt: sub.createdAt,
      active: sub.active,
      isAfterCreated,
      hasAlreadySent,
    },
    );

    if (!isAccepted) return;

    let markdown = await options.formatMarkdown(item.contents);
    let classifications = await this.ai.classify({
      item,
      markdown,
      classifiers: options.classifiers,
      sourceLabel: presentation.sourceLabel,
      gameName: options.gameName,
      logContext,
    });
    let category: NewsCategory | undefined;

    if (isNewsCategory(classifications.category)) category = classifications.category;

    let description: string | undefined;
    let buttons: NewsActionButton[] | undefined;

    if (markdown && sub.summarize !== false) {
      let summarized = await this.ai.summarizeNews({
        item,
        markdown,
        sourceLabel: presentation.sourceLabel,
        gameName: classifications.game ?? options.gameName,
        sourceUrl: options.sourceUrl,
        extraLinks: options.extraLinks,
        category,
        logContext,
      });

      description = summarized.description;
      buttons = summarized.buttons;
    }

    let finalDescription = description ?? presentation.fallbackDescription;
    let sent = await this.sendNews(
      item,
      sub,
      classifications,
      finalDescription,
      buttons,
      options,
    );

    if (sent) await subscriptions.markNewsSent(sub.id, item.id, item.published);
  }

  private async sendNews<TId extends string | number>(
    item: NewsArticle,
    sub: NewsSubscription<TId>,
    classifications: Readonly<Record<string, string>>,
    description: string | undefined,
    buttons: NewsActionButton[] | undefined,
    options: NewsNotificationOptions,
  ) {
    let { presentation } = options;
    let category: NewsCategory | undefined;

    if (isNewsCategory(classifications.category)) category = classifications.category;

    let imageUrl = item.imageUrl ?? sub.headerImage;
    let authorName: string;

    if (presentation.authorName)
      authorName = presentation.authorName(classifications);
    else if (category)
      authorName = NEWS_CATEGORY_LABELS[category];
    else
      authorName = presentation.defaultPostType;

    let embed: NonNullable<RESTPostAPIChannelMessageJSONBody["embeds"]>[number] = {
      title: truncate(item.title, MAX_EMBED_TITLE_CHARS),
      url: item.url,
      author: {
        name: authorName,
        url: sub.url,
      },
      timestamp: item.published,
      color: presentation.embedColor,
    };

    if (description) embed.description = truncate(description, MAX_EMBED_DESCRIPTION_CHARS);

    if (imageUrl) embed.image = { url: imageUrl };

    let message: RESTPostAPIChannelMessageJSONBody = {
      content: presentation.content(classifications),
      embeds: [embed],
    };

    if (buttons && buttons.length > 0)
      message.components = [
        {
          type: ComponentType.ActionRow,
          components: buttons.slice(0, 5).map((button) => ({
            type: ComponentType.Button,
            style: ButtonStyle.Link,
            label: truncate(button.label, 80),
            url: button.url,
          })),
        },
      ];

    let constructedLog: Record<string, unknown> = {
      provider: presentation.provider,
      subId: sub.id,
      itemId: item.id,
      postType: authorName,
      classifications,
      hasDescription: Boolean(description),
    };

    if (buttons && buttons.length > 0) constructedLog.buttons = buttons;

    this.logger.info("News Discord message constructed", constructedLog);

    let sent = await this.discord.sendMessage(presentation.provider, message, sub.channel);

    if (sent)
      this.logger.info("News Discord message sent", {
        provider: presentation.provider,
        subId: sub.id,
        itemId: item.id,
        discord: sent,
      });

    return sent;
  }
}

function isNewsCategory(value: string | undefined): value is NewsCategory {
  return (
    value === "patch_notes" ||
    value === "game_update" ||
    value === "marketing" ||
    value === "community"
  );
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;

  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}
