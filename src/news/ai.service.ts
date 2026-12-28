import type { StratalEnv } from "stratal";
import { DI_TOKENS, Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";
import { z } from "zod/mini";

import { formatHtmlMarkdown } from "@/news/html";
import type {
  NewsActionButton,
  NewsArticle,
  NewsCategory,
  NewsClassifier,
  NewsSummaryResult,
} from "@/types/news";

const NEWS_AI_MODEL = "@cf/google/gemma-4-26b-a4b-it" as const;
const NEWS_CLASSIFIER_MODEL = "@cf/cloudflare/clef-flash" as const;
const MAX_AI_INPUT_CHARS = 12_000;
const MAX_CLASSIFIER_INPUT_CHARS = 1_500;

const clefAnswersSchema = z.object({
  answers: z.record(
    z.string(),
    z.object({
      choice: z.string(),
      confidence: z.number(),
    }),
  ),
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

const NEWS_SUMMARY_RESPONSE_FORMAT = {
  type: "json_schema" as const,
  json_schema: {
    name: "news_summary",
    strict: true,
    schema: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Concise Discord Markdown bullet-point summary of the announcement.",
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

const NEWS_BUTTONS_PROMPT =
  "Return JSON with `summary` and `buttons`. Put the Discord Markdown bullet points in `summary`. Add 1 to 3 entries in `buttons` only when the post specifically directs readers to a primary call-to-action—such as buying or viewing a new DLC, expansion, bundle, or sale, watching a livestream or trailer (e.g. Twitch or YouTube), claiming drops or quests, joining a playtest, taking a survey, or reading an external changelog. Ignore boilerplate social/community footer links (such as generic Twitter, Discord, Instagram, or TikTok links) and ignore the base game store page unless the game itself is on sale or launching; return an empty `buttons` array when there is no clear call-to-action. Keep each `label` short and action-oriented (under 40 characters, e.g. `Watch on Twitch`, `View DLC on Steam`, `Watch Trailer`).";

const NEWS_SUMMARY_PROMPTS: Readonly<Record<NewsCategory, string>> = {
  patch_notes:
    "Summarize only the most impactful gameplay, balance, feature, and critical bug-fix changes from these patch notes in 2 to 5 concise Discord Markdown bullet points (`- ...`). Ignore minor or cosmetic fixes, localization tweaks, and boilerplate. Do not include an intro line, closing line, or speculation.",
  game_update:
    "Summarize the concrete new content, mechanics, features, and release dates from this game update in 1 to 4 concise Discord Markdown bullet points (`- ...`). Omit hype, filler adjectives, thank-yous, and boilerplate. Do not include an intro line, closing line, or speculation.",
  marketing:
    "Extract only the concrete offer, release or event dates, rewards, discounts, or key facts from this announcement in 1 to 3 concise Discord Markdown bullet points (`- ...`). Omit promotional fluff, hype, thank-yous, restating the title, and generic PR statements (such as monitoring feedback or thanking new and returning players). Do not include an intro line, closing line, or speculation.",
  community:
    "Summarize only the concrete news, schedule, or key takeaway from this post in 1 to 3 concise Discord Markdown bullet points (`- ...`). Omit pleasantries, hype, thank-yous, restating the title, and generic PR statements. Do not include an intro line, closing line, or speculation.",
};

export const newsCategoryClassifier: NewsClassifier = {
  key: "category",
  instructions: "Classify this game news post into the single best category.",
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
};

export interface ClassifyNewsOptions {
  item: NewsArticle;
  markdown: string;
  classifiers: readonly NewsClassifier[];
  sourceLabel: string;
  gameName?: string;
  logContext?: Record<string, unknown>;
}

export interface SummarizeNewsOptions {
  item: NewsArticle;
  markdown: string;
  sourceLabel: string;
  gameName?: string;
  sourceUrl?: string;
  extraLinks?: readonly string[];
  category?: NewsCategory;
  logContext?: Record<string, unknown>;
}

@Transient()
export class NewsAiService {
  constructor(
    @inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv,
    @inject(LOGGER_TOKENS.LoggerService) private readonly logger: LoggerService,
  ) {}

  /**
   * Try converting HTML to Markdown via Workers AI `toMarkdown()`, logging the
   * outcome so quality and token usage can be inspected. Falls back to the
   * local `node-html-markdown`-based `formatHtmlMarkdown()` on error or empty output.
   */
  async toMarkdown(
    html: string,
    options?: { hostname?: string; logContext?: Record<string, unknown> },
  ): Promise<string> {
    if (!html) return "";

    try {
      let conversionOptions = undefined;

      if (options?.hostname) conversionOptions = { conversionOptions: { html: { hostname: options.hostname } } };

      let result = await this.env.AI.toMarkdown(
        {
          name: "article.html",
          blob: new Blob([html], { type: "text/html" }),
        },
        conversionOptions,
      );

      if (result.format === "markdown" && result.data.trim()) {
        let markdown = result.data.trim();

        this.logger.info("Workers AI toMarkdown succeeded", {
          ...options?.logContext,
          tokens: result.tokens,
          inputChars: html.length,
          outputChars: markdown.length,
          preview: truncate(markdown, 200),
        });
        return markdown;
      }

      let conversionError: string | undefined;

      if ("error" in result) conversionError = result.error;

      this.logger.warn("Workers AI toMarkdown returned empty or error result; falling back", {
        ...options?.logContext,
        format: result.format,
        error: conversionError,
      });
    } catch (error) {
      this.logger.warn("Workers AI toMarkdown failed; falling back to node-html-markdown", {
        ...options?.logContext,
        error: errorMessage(error),
      });
    }

    return formatHtmlMarkdown(html);
  }

  /**
   * Run an array of classifiers against a news article. Any classifier whose
   * `fastPath` returns a value is resolved without calling AI; the remaining
   * classifiers are batched into a single `clef-flash` request.
   */
  async classify(options: ClassifyNewsOptions): Promise<Record<string, string>> {
    let resolved: Record<string, string> = {};
    let pending: NewsClassifier[] = [];

    for (let classifier of options.classifiers) {
      let shortcut = classifier.fastPath?.(options.item);

      if (shortcut) resolved[classifier.key] = shortcut;
      else pending.push(classifier);
    }

    if (pending.length === 0) {
      this.logger.info("News classified by fast-path", {
        ...options.logContext,
        source: options.sourceLabel,
        classifications: resolved,
      });
      return resolved;
    }

    let excerpt = truncate(options.markdown, MAX_CLASSIFIER_INPUT_CHARS);
    let headerLines = [`Title: ${options.item.title}`];

    if (options.gameName) headerLines.unshift(`Game: ${options.gameName}`);
    else headerLines.unshift(`Source: ${options.sourceLabel}`);

    let state = headerLines.join("\n");

    if (excerpt) state = `${state}\n\n${excerpt}`;

    let questions = Object.fromEntries(
      pending.map((classifier) => [
        classifier.key,
        {
          type: "choice" as const,
          instructions: classifier.instructions,
          criteria: classifier.criteria,
        },
      ]),
    );

    try {
      let result = await this.env.AI.run(NEWS_CLASSIFIER_MODEL, {
        model: "clef-flash",
        state,
        questions,
      });
      let parsed = clefAnswersSchema.safeParse(result);

      if (!parsed.success) {
        this.logger.warn("Unexpected news classification response", {
          ...options.logContext,
          source: options.sourceLabel,
        });
        return resolved;
      }

      let confidences: Record<string, number> = {};

      for (let classifier of pending) {
        let answer = parsed.data.answers[classifier.key];

        if (!answer || !(answer.choice in classifier.criteria)) continue;

        resolved[classifier.key] = answer.choice;
        confidences[classifier.key] = answer.confidence;
      }

      this.logger.info("News classified", {
        ...options.logContext,
        source: options.sourceLabel,
        classifications: resolved,
        confidences,
      });

      return resolved;
    } catch (error) {
      this.logger.warn("News classification failed", {
        ...options.logContext,
        source: options.sourceLabel,
        error: errorMessage(error),
      });
      return resolved;
    }
  }

  /**
   * Generate a concise Discord Markdown bullet summary for a news post,
   * tailored to its classified category, and pick relevant call-to-action link
   * buttons. Returns an empty result on error so the Discord post still goes out.
   */
  async summarizeNews(options: SummarizeNewsOptions): Promise<NewsSummaryResult> {
    let truncatedInput = truncate(options.markdown, MAX_AI_INPUT_CHARS);
    let extraLinks: string[] = [];

    if (options.markdown.length > MAX_AI_INPUT_CHARS && options.extraLinks)
      extraLinks = options.extraLinks.filter((url) => !truncatedInput.includes(url));

    let headerLines: string[] = [];

    if (options.gameName) headerLines.push(`Game: ${options.gameName}`);
    else headerLines.push(`Source: ${options.sourceLabel}`);

    if (options.sourceUrl) headerLines.push(`Source page: ${options.sourceUrl}`);

    headerLines.push(`Title: ${options.item.title}`);

    if (extraLinks.length > 0) headerLines.push(`Additional links: ${extraLinks.join(", ")}`);

    let userContent = `${headerLines.join("\n")}\n\n${truncatedInput}`;
    let systemPrompt = `${NEWS_SUMMARY_PROMPTS[options.category ?? "community"]} ${NEWS_BUTTONS_PROMPT}`;

    try {
      let result = await this.env.AI.run(NEWS_AI_MODEL, {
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
        response_format: NEWS_SUMMARY_RESPONSE_FORMAT,
      });
      let rawContent = result.choices[0]?.message.content?.trim() ?? "";

      if (!rawContent) return {};

      let rawJson: unknown;

      try {
        rawJson = JSON.parse(rawContent);
      } catch {
        this.logger.warn("Workers AI news summary was not valid JSON; posting without summary", {
          ...options.logContext,
          source: options.sourceLabel,
        });
        return {};
      }

      let parsed = summaryResultSchema.safeParse(rawJson);

      if (!parsed.success) {
        this.logger.warn("Unexpected Workers AI news summary response", {
          ...options.logContext,
          source: options.sourceLabel,
        });
        return {};
      }

      let description = parsed.data.summary.trim() || undefined;
      let buttons = sanitizeButtons(parsed.data.buttons);

      let summaryResult: NewsSummaryResult = { description };

      if (buttons.length > 0) summaryResult.buttons = buttons;

      return summaryResult;
    } catch (error) {
      this.logger.warn("Workers AI news summarization failed; posting without summary", {
        ...options.logContext,
        source: options.sourceLabel,
        error: errorMessage(error),
      });
      return {};
    }
  }
}

/**
 * Filter model-returned buttons down to well-formed, deduplicated HTTP(S) link
 * buttons within Discord's limits.
 */
function sanitizeButtons(rawButtons: NewsActionButton[]): NewsActionButton[] {
  let seen = new Set<string>();
  let buttons: NewsActionButton[] = [];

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

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;

  return String(error);
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;

  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}
