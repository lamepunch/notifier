import type { Provider } from "@/types";

export interface NewsSubscription<TId extends string | number = string | number> {
  id: TId;
  name: string;
  url: string;
  active: boolean;
  channel: string;
  headerImage?: string;
  summarize?: boolean;
  createdAt: string;
}

export interface NewsArticle {
  id: string;
  title: string;
  url: string;
  contents: string;
  description?: string;
  published: string;
  publishedAt: number;
  imageUrl?: string;
  author?: string;
}

export type NewsCategory = "patch_notes" | "game_update" | "marketing" | "community";

export const NEWS_CATEGORY_LABELS: Readonly<Record<NewsCategory, string>> = {
  patch_notes: "Patch Notes",
  game_update: "Game Update",
  marketing: "Marketing",
  community: "Community",
};

export interface NewsActionButton {
  label: string;
  url: string;
}

export interface NewsSummaryResult {
  description?: string;
  buttons?: NewsActionButton[];
}

export interface NewsClassifier {
  /** Key stored on `classifications` and sent in `clef-flash`'s `questions` map. */
  key: string;
  instructions: string;
  criteria: Record<string, string>;
  /** Optional metadata shortcut to skip calling `clef-flash` for this classifier. */
  fastPath?: (item: NewsArticle) => string | undefined;
}

export interface NewsPresentation {
  provider: Provider;
  sourceLabel: string;
  defaultPostType: string;
  embedColor: number;
  /** Discord message text shown above the embed. */
  content: (classifications: Readonly<Record<string, string>>) => string;
  /** Embed author name shown above the title. */
  authorName?: (classifications: Readonly<Record<string, string>>) => string;
  /** Fallback embed description when summarization is disabled or returns empty. */
  fallbackDescription?: string;
}

export interface NewsNotificationOptions {
  presentation: NewsPresentation;
  formatMarkdown: (raw: string) => string | Promise<string>;
  classifiers: readonly NewsClassifier[];
  /** Extra URLs appended to AI input when the Markdown body is truncated. */
  extraLinks?: readonly string[];
  /** Header value passed to AI as the game/feed label when no `game` classifier sets one. */
  gameName?: string;
  /** Label + URL context line passed to AI (e.g. "Store page: https://..."). */
  sourceUrl?: string;
}
