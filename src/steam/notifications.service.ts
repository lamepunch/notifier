import type { StratalEnv } from "stratal";
import { DI_TOKENS, Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";
import { z } from "stratal/validation";

import type { SteamNewsItem, SteamSubscription } from "@/types/steam";
import { DiscordService } from "@/discord/discord.service";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";

const STEAM_EMBED_COLOR = 6_734_068;
const DEFAULT_STEAM_POST_TYPE = "Steam News";
const STEAM_AI_MODEL = "@cf/google/gemma-4-26b-a4b-it" as const;
const STEAM_CLASSIFIER_MODEL = "@cf/cloudflare/clef-flash" as const;
const MAX_VERBATIM_CHARS = 1_000;
const MAX_AI_INPUT_CHARS = 12_000;
const MAX_CLASSIFIER_INPUT_CHARS = 1_500;
const MAX_EMBED_TITLE_CHARS = 256;
const MAX_EMBED_DESCRIPTION_CHARS = 4_096;

const clefResultSchema = z.object({
  answers: z.object({
    category: z.object({
      choice: z.enum(["patch_notes", "game_update", "marketing", "community"]),
      confidence: z.number(),
    }),
  }),
});

type SteamNewsCategory = z.infer<typeof clefResultSchema>["answers"]["category"]["choice"];

const STEAM_CATEGORY_LABELS: Readonly<Record<SteamNewsCategory, string>> = {
  patch_notes: "Patch Notes",
  game_update: "Game Update",
  marketing: "Marketing",
  community: "Community",
};

const STEAM_SUMMARY_PROMPTS: Readonly<Record<SteamNewsCategory, string>> = {
  patch_notes:
    "Summarize only the most impactful gameplay, balance, feature, and critical bug-fix changes from these Steam patch notes in 2 to 5 concise Discord Markdown bullet points (`- ...`). Ignore minor or cosmetic fixes, localization tweaks, and boilerplate. Do not include an intro line, closing line, or speculation.",
  game_update:
    "Summarize the concrete new content, mechanics, features, and release dates from this Steam game update in 1 to 4 concise Discord Markdown bullet points (`- ...`). Omit hype, filler adjectives, thank-yous, and boilerplate. Do not include an intro line, closing line, or speculation.",
  marketing:
    "Extract only the concrete offer, release or event dates, rewards, discounts, or key facts from this Steam announcement in 1 to 3 concise Discord Markdown bullet points (`- ...`). Omit promotional fluff, hype, thank-yous, restating the title, and generic PR statements (such as monitoring feedback or thanking new and returning players). Do not include an intro line, closing line, or speculation.",
  community:
    "Summarize only the concrete news, schedule, or key takeaway from this Steam post in 1 to 3 concise Discord Markdown bullet points (`- ...`). Omit pleasantries, hype, thank-yous, restating the title, and generic PR statements. Do not include an intro line, closing line, or speculation.",
};

@Transient()
export class SteamNotificationService {
  constructor(
    @inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv,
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
    let category = await this.classifyNews(item, sub.name, markdown);
    let description: string | undefined;

    if (markdown)
      if (markdown.length <= MAX_VERBATIM_CHARS) description = markdown;
      else if (sub.summarize !== false)
        description = await this.summarizeNews(item, sub.name, markdown, category);

    let postType = category ? STEAM_CATEGORY_LABELS[category] : undefined;
    let discordMessage = await this.sendSteamNews(item, sub, description, postType);

    if (discordMessage) await this.subscriptions.markNewsSent(sub.id, item.gid, item.published);
  }

  /**
   * Post a Steam news embed to Discord, falling back to the app's `headerImage`
   * when the post has no embedded image. Returns `{ channelId, messageId }`, or
   * undefined if Discord rejected the request.
   */
  async sendSteamNews(
    item: SteamNewsItem,
    sub: SteamSubscription,
    description?: string,
    postType?: string,
  ) {
    let imageUrl = item.imageUrl ?? sub.headerImage;
    let authorName = postType ?? DEFAULT_STEAM_POST_TYPE;
    let message = {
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
    };

    this.logger.info("Steam Discord message constructed", {
      appId: sub.id,
      gid: item.gid,
      postType: authorName,
      hasDescription: Boolean(description),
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

  /**
   * Generate a concise Discord Markdown bullet summary for a long Steam post,
   * tailored to its classified category. Returns undefined on error so the
   * Discord post still goes out without a description.
   */
  private async summarizeNews(
    item: SteamNewsItem,
    appName: string,
    markdown: string,
    category?: SteamNewsCategory,
  ): Promise<string | undefined> {
    let truncatedInput = truncate(markdown, MAX_AI_INPUT_CHARS);
    let systemPrompt = STEAM_SUMMARY_PROMPTS[category ?? "community"];

    try {
      let result = await this.env.AI.run(STEAM_AI_MODEL, {
        messages: [
          {
            role: "system",
            content: systemPrompt,
          },
          {
            role: "user",
            content: `Game: ${appName}\nTitle: ${item.title}\n\n${truncatedInput}`,
          },
        ],
        max_tokens: 350,
        temperature: 0.2,
        chat_template_kwargs: { enable_thinking: false },
      });
      let text = result.choices[0]?.message.content?.trim() ?? "";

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

  /**
   * Classify a Steam post into one of the four categories for the embed label
   * and summary prompt. Steam's `patchnotes` tag is a fast-path since many
   * studios omit it on major updates; everything else goes through `clef-flash`.
   * Returns undefined on classifier errors so the announcement still posts.
   */
  private async classifyNews(
    item: SteamNewsItem,
    appName: string,
    markdown: string,
  ): Promise<SteamNewsCategory | undefined> {
    if (item.tags?.includes("patchnotes")) {
      this.logger.info("Steam news classified by patchnotes tag", {
        appId: item.appId,
        gid: item.gid,
        tags: item.tags,
      });
      return "patch_notes";
    }

    let excerpt = truncate(markdown, MAX_CLASSIFIER_INPUT_CHARS);
    let state = excerpt
      ? `Game: ${appName}\nTitle: ${item.title}\n\n${excerpt}`
      : `Game: ${appName}\nTitle: ${item.title}`;

    try {
      let result = await this.env.AI.run(STEAM_CLASSIFIER_MODEL, {
        model: "clef-flash",
        state,
        questions: {
          category: {
            type: "choice",
            instructions: "Classify this Steam game news post into the single best category.",
            criteria: {
              patch_notes:
                "Patch notes, hotfixes, changelogs, bug fixes, balance adjustments, or technical updates.",
              game_update:
                "Substantive game update, expansion, major content release, mechanics overview, roadmap, or important technical/release details players need to know.",
              marketing:
                "Marketing, promotions, player-count or sales milestones, discounts, Twitch drops, Discord quests, referral programs, mystery boxes, merch, trailers, teasers, or DLC/item spotlights.",
              community:
                "Community stories, developer interviews, meet-the-team posts, fan art, esports/tournaments, livestreams, wallpapers, or general celebration posts.",
            },
          },
        },
      });
      let parsed = clefResultSchema.safeParse(result);

      if (!parsed.success) {
        this.logger.warn("Unexpected Steam news classification response", {
          appId: item.appId,
          gid: item.gid,
        });
        return undefined;
      }

      let { choice, confidence } = parsed.data.answers.category;

      this.logger.info("Steam news classified", {
        appId: item.appId,
        gid: item.gid,
        tags: item.tags,
        category: choice,
        confidence,
      });

      return choice;
    } catch (error) {
      this.logger.warn("Steam news classification failed", {
        appId: item.appId,
        gid: item.gid,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }
}

/**
 * Convert Steam announcement BBCode/HTML to clean Discord Markdown while
 * stripping embedded media (already surfaced via `embed.image`).
 */
function formatSteamMarkdown(raw: string): string {
  return raw
    .replace(/\[img\b[^\]]*\][\s\S]*?\[\/img\]/gi, "")
    .replace(/\[previewyoutube=[^\]]*\][\s\S]*?\[\/previewyoutube\]/gi, "")
    .replace(
      /\[url=(?:"([^"]+)"|'([^']+)'|([^\]]+))\]([\s\S]*?)\[\/url\]/gi,
      (
        _match,
        dq: string | undefined,
        sq: string | undefined,
        bare: string | undefined,
        label: string,
      ) => {
        let href = (dq ?? sq ?? bare ?? "").trim();
        let text = label.trim();

        if (!text) return href;

        if (/^https?:\/\//i.test(href) && text !== href && !text.includes("\n"))
          return `[${text}](${href})`;

        return text;
      },
    )
    .replace(/\[b\]([\s\S]*?)\[\/b\]/gi, (_m, text: string) => wrapInline("**", text))
    .replace(/\[i\]([\s\S]*?)\[\/i\]/gi, (_m, text: string) => wrapInline("*", text))
    .replace(/\[u\]([\s\S]*?)\[\/u\]/gi, (_m, text: string) => wrapInline("__", text))
    .replace(/\[strike\]([\s\S]*?)\[\/strike\]/gi, (_m, text: string) => wrapInline("~~", text))
    .replace(/\[spoiler\]([\s\S]*?)\[\/spoiler\]/gi, (_m, text: string) => wrapInline("||", text))
    .replace(/\[h[1-3]\]([\s\S]*?)\[\/h[1-3]\]/gi, (_m, text: string) => {
      let heading = text.trim();

      return heading ? `\n\n### ${heading}\n\n` : "\n";
    })
    .replace(/\[h[4-6]\]([\s\S]*?)\[\/h[4-6]\]/gi, (_m, text: string) => {
      let heading = text.trim();

      return heading ? `\n\n**${heading}**\n\n` : "\n";
    })
    .replace(/\[\*\]\s*(?:\[p\]\s*)?/gi, "\n- ")
    .replace(/\[\/p\]\s*\[\/\*\]/gi, "")
    .replace(/\[\/\*\]/gi, "")
    .replace(/\[\/?(?:list|olist)\]/gi, "\n")
    .replace(/\[\/p\]\s*\[p\]/gi, "\n\n")
    .replace(/\[\/?p\]/gi, "\n\n")
    .replace(
      /\[\/?(?:noparse|code|quote|table|tr|th|td|hr|expand|carousel|dynamiclink)[^\]]*\]/gi,
      "\n",
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|\u00a0/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{2,}(- )/g, "\n$1")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function wrapInline(marker: string, text: string): string {
  let trimmed = text.trim();

  if (!trimmed) return "";

  let leading = text.startsWith(" ") ? " " : "";
  let trailing = text.endsWith(" ") ? " " : "";

  return `${leading}${marker}${trimmed}${marker}${trailing}`;
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;

  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}
