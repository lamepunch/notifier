import type { StratalEnv } from "stratal";
import { DI_TOKENS, Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";

import type { SteamNewsItem, SteamSubscription } from "@/types/steam";
import { DiscordService } from "@/discord/discord.service";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";

const STEAM_EMBED_COLOR = 6_734_068;
const STEAM_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast" as const;
const MAX_AI_INPUT_CHARS = 12_000;
const MAX_EMBED_TITLE_CHARS = 256;
const MAX_EMBED_DESCRIPTION_CHARS = 4_096;

@Transient()
export class SteamNotificationService {
  constructor(
    @inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv,
    @inject(DiscordService) private readonly discord: DiscordService,
    @inject(SteamSubscriptionRepository)
    private readonly subscriptions: SteamSubscriptionRepository,
    @inject(LOGGER_TOKENS.LoggerService) private readonly logger: LoggerService,
  ) {}

  async notifyIfNewSteamNews(item: SteamNewsItem, sub: SteamSubscription): Promise<boolean> {
    let createdAtMs = Date.parse(sub.createdAt);
    let isAfterCreated = Number.isFinite(createdAtMs) && item.publishedAt > createdAtMs;
    let hasAlreadySent =
      sub.active && isAfterCreated ? await this.subscriptions.hasSentNews(sub.id, item.gid) : false;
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

    if (!isAccepted) return false;

    let summary = sub.summarize === true ? await this.summarizeNews(item, sub.name) : undefined;
    let sent = await this.sendSteamNews(item, sub, summary);

    if (!sent) return false;

    await this.subscriptions.markNewsSent(sub.id, item.gid, item.published);
    return true;
  }

  async sendSteamNews(item: SteamNewsItem, sub: SteamSubscription, summary?: string) {
    let imageUrl = item.imageUrl ?? sub.headerImage;
    let message = {
      content: `:newspaper: New Steam news for **${sub.name}**!`,
      embeds: [
        {
          title: truncate(item.title, MAX_EMBED_TITLE_CHARS),
          url: item.url,
          ...(summary ? { description: truncate(summary, MAX_EMBED_DESCRIPTION_CHARS) } : {}),
          ...(imageUrl ? { image: { url: imageUrl } } : {}),
          author: {
            name: sub.name,
            url: sub.url,
          },
          timestamp: item.published,
          color: STEAM_EMBED_COLOR,
        },
      ],
    };

    this.logger.info("Steam Discord message constructed", {
      appId: sub.id,
      gid: item.gid,
      summarized: Boolean(summary),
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

  private async summarizeNews(item: SteamNewsItem, appName: string): Promise<string | undefined> {
    let plainText = stripSteamMarkup(item.contents);

    if (!plainText) return undefined;

    let truncatedInput = truncate(plainText, MAX_AI_INPUT_CHARS);

    try {
      let result = await this.env.AI.run(STEAM_AI_MODEL, {
        messages: [
          {
            role: "system",
            content:
              "Summarize this Steam game announcement or patch notes in 2 to 4 concise Discord Markdown bullet points (`- ...`). Cover only concrete facts from the post. Do not include an intro line, closing line, or speculation.",
          },
          {
            role: "user",
            content: `Game: ${appName}\nTitle: ${item.title}\n\n${truncatedInput}`,
          },
        ],
        max_tokens: 250,
        temperature: 0.2,
      });
      let text =
        typeof result === "object" &&
        result !== null &&
        "response" in result &&
        typeof result.response === "string"
          ? result.response.trim()
          : "";

      return text || undefined;
    } catch (error) {
      this.logger.warn("Steam Workers AI summarization failed; posting without summary", {
        appId: item.appId,
        gid: item.gid,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }
}

function stripSteamMarkup(raw: string): string {
  return raw
    .replace(/\[img\b[^\]]*\][\s\S]*?\[\/img\]/gi, " ")
    .replace(/\[previewyoutube=[^\]]*\][\s\S]*?\[\/previewyoutube\]/gi, " ")
    .replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, "$2")
    .replace(/\[\*\]/g, "\n- ")
    .replace(
      /\[\/?(?:h[1-6]|b|i|u|strike|spoiler|noparse|code|quote|list|olist|table|tr|th|td|hr|p|expand|carousel|dynamiclink)[^\]]*\]/gi,
      "\n",
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;

  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}
