import {
  ButtonStyle,
  ComponentType,
  type RESTPostAPIChannelMessageJSONBody,
} from "discord-api-types/v10";
import type { StratalEnv } from "stratal";
import { DI_TOKENS, Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";
import { z } from "zod/mini";

import type { SteamNewsItem, SteamSubscription } from "@/types/steam";
import { DiscordService } from "@/discord/discord.service";
import { extractEmbeddedLinks, formatSteamMarkdown } from "@/steam/bbcode";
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

const summaryResultSchema = z.object({
  summary: z.string(),
  buttons: z.array(
    z.object({
      url: z.string(),
      label: z.string(),
    }),
  ),
});

type SteamNewsCategory = z.infer<typeof clefResultSchema>["answers"]["category"]["choice"];

interface SteamActionButton {
  label: string;
  url: string;
}

interface SteamSummaryResult {
  description?: string;
  buttons?: SteamActionButton[];
}

const STEAM_SUMMARY_RESPONSE_FORMAT = {
  type: "json_schema" as const,
  json_schema: {
    name: "steam_news_summary",
    strict: true,
    schema: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Concise Discord Markdown bullet-point summary of the Steam announcement.",
        },
        buttons: {
          type: "array",
          description:
            "0 to 3 link buttons for primary calls-to-action from the post (store page, DLC, sale, livestream, trailer, playtest, survey, drops/quests). Empty array when there is no clear call-to-action.",
          items: {
            type: "object",
            properties: {
              url: {
                type: "string",
                description: "Destination URL for the button.",
              },
              label: {
                type: "string",
                description:
                  "Short action-oriented button label under 40 characters (for example, 'Watch on Twitch', 'View DLC on Steam', 'Watch Trailer', 'Take Survey').",
              },
            },
            required: ["url", "label"],
            additionalProperties: false,
          },
        },
      },
      required: ["summary", "buttons"],
      additionalProperties: false,
    },
  },
};

const STEAM_BUTTONS_PROMPT =
  "Return JSON with `summary` and `buttons`. Put the Discord Markdown bullet points in `summary`. Add 1 to 3 entries in `buttons` only when the post specifically directs readers to a primary call-to-action—such as buying or viewing a new DLC, expansion, bundle, or sale, watching a livestream or trailer (e.g. Twitch or YouTube), claiming drops or quests, joining a playtest, taking a survey, or reading an external changelog. Ignore boilerplate social/community footer links (such as generic Twitter, Discord, Instagram, or TikTok links) and ignore the base game store page unless the game itself is on sale or launching; return an empty `buttons` array when there is no clear call-to-action. Keep each `label` short and action-oriented (under 40 characters, e.g. `Watch on Twitch`, `View DLC on Steam`, `Watch Trailer`).";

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
    let buttons: SteamActionButton[] | undefined;

    if (markdown)
      if (markdown.length <= MAX_VERBATIM_CHARS) {
        description = markdown;
      } else if (sub.summarize !== false) {
        let summarized = await this.summarizeNews(item, sub, markdown, category);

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

  /**
   * Generate a concise Discord Markdown bullet summary for a long Steam post,
   * tailored to its classified category, and pick relevant call-to-action link
   * buttons (store pages, livestreams, trailers, surveys, etc.). Returns an
   * empty result on error so the Discord post still goes out.
   */
  private async summarizeNews(
    item: SteamNewsItem,
    sub: SteamSubscription,
    markdown: string,
    category?: SteamNewsCategory,
  ): Promise<SteamSummaryResult> {
    let truncatedInput = truncate(markdown, MAX_AI_INPUT_CHARS);
    let extraLinks =
      markdown.length > MAX_AI_INPUT_CHARS
        ? extractEmbeddedLinks(item.contents).filter((url) => !truncatedInput.includes(url))
        : [];
    let headerLines = [
      `Game: ${sub.name}`,
      `Store page: ${sub.url}`,
      `Title: ${item.title}`,
      ...(extraLinks.length > 0 ? [`Additional links: ${extraLinks.join(", ")}`] : []),
    ];
    let userContent = `${headerLines.join("\n")}\n\n${truncatedInput}`;
    let systemPrompt = `${STEAM_SUMMARY_PROMPTS[category ?? "community"]} ${STEAM_BUTTONS_PROMPT}`;

    try {
      let result = await this.env.AI.run(STEAM_AI_MODEL, {
        messages: [
          {
            role: "system",
            content: systemPrompt,
          },
          {
            role: "user",
            content: userContent,
          },
        ],
        max_tokens: 550,
        temperature: 0.2,
        chat_template_kwargs: { enable_thinking: false },
        response_format: STEAM_SUMMARY_RESPONSE_FORMAT,
      });
      let rawContent = result.choices[0]?.message.content?.trim() ?? "";

      if (!rawContent) return {};

      let rawJson: unknown;

      try {
        rawJson = JSON.parse(rawContent);
      } catch {
        this.logger.warn("Steam Workers AI summary was not valid JSON; posting without summary", {
          appId: item.appId,
          gid: item.gid,
        });
        return {};
      }

      let parsed = summaryResultSchema.safeParse(rawJson);

      if (!parsed.success) {
        this.logger.warn("Unexpected Steam Workers AI summary response", {
          appId: item.appId,
          gid: item.gid,
        });
        return {};
      }

      let description = parsed.data.summary.trim() || undefined;
      let buttons = sanitizeButtons(parsed.data.buttons);

      return {
        description,
        ...(buttons.length > 0 ? { buttons } : {}),
      };
    } catch (error) {
      this.logger.warn("Steam Workers AI summarization failed; posting without summary", {
        appId: item.appId,
        gid: item.gid,
        error: error instanceof Error ? error.message : String(error),
      });
      return {};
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
 * Filter model-returned buttons down to well-formed, deduplicated HTTP(S) link
 * buttons within Discord's limits.
 */
function sanitizeButtons(rawButtons: SteamActionButton[]): SteamActionButton[] {
  let seen = new Set<string>();
  let buttons: SteamActionButton[] = [];

  for (let button of rawButtons) {
    let rawUrl = button.url.trim();
    let parsed: URL;

    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }

    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || rawUrl.length > 512)
      continue;

    let key = `${parsed.origin.toLowerCase()}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`;

    if (seen.has(key)) continue;

    seen.add(key);

    let label = button.label.trim() || parsed.hostname.replace(/^www\./, "");

    buttons.push({ url: parsed.toString(), label });

    if (buttons.length >= 3) break;
  }

  return buttons;
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;

  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}
