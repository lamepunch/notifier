import {
  ButtonStyle,
  ComponentType,
  type RESTPostAPIChannelMessageJSONBody,
} from "discord-api-types/v10";
import { Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";

import { DiscordService } from "@/discord/discord.service";
import { STEAM_CATEGORY_LABELS, SteamAiService, type SteamActionButton } from "@/steam/ai.service";
import { formatSteamMarkdown } from "@/steam/bbcode";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";
import type { SteamNewsItem, SteamSubscription } from "@/types/steam";

const STEAM_EMBED_COLOR = 6_734_068;
const DEFAULT_STEAM_POST_TYPE = "Steam News";
const MAX_VERBATIM_CHARS = 1_000;
const MAX_EMBED_TITLE_CHARS = 256;
const MAX_EMBED_DESCRIPTION_CHARS = 4_096;

@Transient()
export class SteamNotificationService {
  constructor(
    @inject(SteamAiService) private readonly ai: SteamAiService,
    @inject(DiscordService) private readonly discord: DiscordService,
    @inject(SteamSubscriptionRepository)
    private readonly subscriptions: SteamSubscriptionRepository,
    @inject(LOGGER_TOKENS.LoggerService) private readonly logger: LoggerService,
  ) {}

  /**
   * Post a Steam announcement to Discord if the subscription is active, the post
   * is newer than the subscription, and it hasn't been sent yet. Only marks the
   * announcement as sent after Discord accepts the message, so failed sends are
   * retried on a subsequent poll.
   */
  async notifyIfNewSteamNews(item: SteamNewsItem, sub: SteamSubscription): Promise<void> {
    let createdAtMs = Date.parse(sub.createdAt);
    let isAfterCreated = Number.isFinite(createdAtMs) && item.publishedAt > createdAtMs;
    let hasAlreadySent = false;

    if (sub.active && isAfterCreated)
      hasAlreadySent = await this.subscriptions.hasSentNews(sub.id, item.gid);

    let isAccepted = sub.active && isAfterCreated && !hasAlreadySent;

    this.logger.info(
      isAccepted ? "Steam news accepted, sending notification" : "Steam news skipped",
      {
        gid: item.gid,
        appId: sub.id,
        published: item.published,
        createdAt: sub.createdAt,
        active: sub.active,
        isAfterCreated,
        hasAlreadySent,
      },
    );

    if (!isAccepted) return;

    let markdown = formatSteamMarkdown(item.contents);
    let category = await this.ai.classifyNews(item, sub.name, markdown);
    let description: string | undefined;
    let buttons: SteamActionButton[] | undefined;

    if (markdown)
      if (markdown.length <= MAX_VERBATIM_CHARS) {
        description = markdown;
      } else if (sub.summarize !== false) {
        let summarized = await this.ai.summarizeNews(item, sub, markdown, category);

        description = summarized.description;
        buttons = summarized.buttons;
      }

    let postType = category ? STEAM_CATEGORY_LABELS[category] : undefined;
    let discordMessage = await this.sendSteamNews(item, sub, description, postType, buttons);

    if (discordMessage) await this.subscriptions.markNewsSent(sub.id, item.gid, item.published);
  }

  /**
   * Post a Steam news embed to Discord, falling back to the app's `headerImage`
   * when the post has no embedded image. Optionally attaches link buttons below
   * the embed. Returns `{ channelId, messageId }`, or undefined if Discord
   * rejected the request.
   */
  async sendSteamNews(
    item: SteamNewsItem,
    sub: SteamSubscription,
    description?: string,
    postType?: string,
    buttons?: SteamActionButton[],
  ) {
    let imageUrl = item.imageUrl ?? sub.headerImage;
    let authorName = postType ?? DEFAULT_STEAM_POST_TYPE;
    let message: RESTPostAPIChannelMessageJSONBody = {
      content: `:newspaper: New Steam news for **${sub.name}**!`,
      embeds: [
        {
          title: truncate(item.title, MAX_EMBED_TITLE_CHARS),
          url: item.url,
          ...(description
            ? { description: truncate(description, MAX_EMBED_DESCRIPTION_CHARS) }
            : {}),
          ...(imageUrl ? { image: { url: imageUrl } } : {}),
          author: {
            name: authorName,
            url: sub.url,
          },
          timestamp: item.published,
          color: STEAM_EMBED_COLOR,
        },
      ],
      ...(buttons && buttons.length > 0
        ? {
            components: [
              {
                type: ComponentType.ActionRow,
                components: buttons.slice(0, 5).map((button) => ({
                  type: ComponentType.Button,
                  style: ButtonStyle.Link,
                  label: truncate(button.label, 80),
                  url: button.url,
                })),
              },
            ],
          }
        : {}),
    };

    this.logger.info("Steam Discord message constructed", {
      appId: sub.id,
      gid: item.gid,
      postType: authorName,
      hasDescription: Boolean(description),
      ...(buttons && buttons.length > 0 ? { buttons } : {}),
    });

    let sent = await this.discord.sendMessage("steam", message, sub.channel);

    if (sent)
      this.logger.info("Steam Discord message sent", {
        appId: sub.id,
        gid: item.gid,
        discord: sent,
      });

    return sent;
  }
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;

  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}
