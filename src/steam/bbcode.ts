const STEAM_CLAN_IMAGE_BASE = "https://clan.fastly.steamstatic.com/images";

const HTTP_URL_RE = /^https?:\/\//i;
const DYNAMIC_LINK_RE = /\[dynamiclink\b[^\]]*\bhref=(?:"([^"]+)"|'([^']+)'|([^\s\]]+))[^\]]*\]/gi;
const DYNAMIC_LINK_WITH_CLOSE_RE =
  /\[dynamiclink\b[^\]]*\bhref=(?:"([^"]+)"|'([^']+)'|([^\s\]]+))[^\]]*\](?:\[\/dynamiclink\])?/gi;
const PREVIEW_YOUTUBE_RE = /\[previewyoutube=["']?([\w-]{11})[^\]]*\]/gi;
const PREVIEW_YOUTUBE_WITH_CLOSE_RE =
  /\[previewyoutube=["']?([\w-]{11})[^\]]*\](?:\[\/previewyoutube\])?/gi;

const INLINE_BBCODE: ReadonlyArray<readonly [string, string]> = [
  ["b", "**"],
  ["i", "*"],
  ["u", "__"],
  ["strike", "~~"],
  ["spoiler", "||"],
];

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  apos: "'",
};

/**
 * Convert Steam announcement BBCode/HTML to clean Discord Markdown while
 * stripping embedded media (already surfaced via `embed.image`).
 */
export function formatSteamMarkdown(raw: string): string {
  let text = replaceMediaAndLinks(raw);

  text = convertBbcodeFormatting(text);
  text = stripRemainingBbcode(text);
  text = convertHtmlAndEntities(text);
  return normalizeWhitespace(text);
}

/**
 * Pull the first usable preview image from a Steam post: BBCode/HTML `img` tags
 * first (expanding Steam's `{STEAM_CLAN_IMAGE}` placeholder), falling back to
 * the YouTube thumbnail for `[previewyoutube=...]` embeds.
 */
export function extractFirstImageUrl(contents: string): string | undefined {
  let bbcodeAttrMatch = contents.match(/\[img\b[^\]]*\bsrc=["']([^"']+)["'][^\]]*\]/i);
  let bbcodeBodyMatch = contents.match(/\[img\]([^[\]]+?)\[\/img\]/i);
  let htmlMatch = contents.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  let raw = bbcodeAttrMatch?.[1]?.trim() ?? bbcodeBodyMatch?.[1]?.trim() ?? htmlMatch?.[1]?.trim();

  if (raw) {
    let resolved = raw.replace(/^\{STEAM_CLAN_IMAGE\}/i, STEAM_CLAN_IMAGE_BASE);

    if (HTTP_URL_RE.test(resolved)) return resolved;
  }

  let youtubeMatch = contents.match(/\[previewyoutube=["']?([\w-]{11})[;"'\]]/i);

  if (youtubeMatch) return `https://i3.ytimg.com/vi/${youtubeMatch[1]}/maxresdefault.jpg`;

  return undefined;
}

/**
 * Extract unique URLs from Steam `[dynamiclink href="..."]` store widgets and
 * `[previewyoutube=...]` video embeds.
 */
export function extractEmbeddedLinks(contents: string): string[] {
  let links = new Set<string>();

  for (let match of contents.matchAll(DYNAMIC_LINK_RE)) {
    let href = unwrapLinkFilter(match[1] ?? match[2] ?? match[3] ?? "");

    if (HTTP_URL_RE.test(href)) links.add(href);
  }

  for (let match of contents.matchAll(PREVIEW_YOUTUBE_RE))
    links.add(`https://www.youtube.com/watch?v=${match[1]}`);

  return [...links];
}

function replaceMediaAndLinks(raw: string): string {
  return raw
    .replace(/\[img\b[^\]]*\][\s\S]*?\[\/img\]/gi, "")
    .replace(
      PREVIEW_YOUTUBE_WITH_CLOSE_RE,
      (_m, id: string) => `\n[Watch on YouTube](https://www.youtube.com/watch?v=${id})\n`,
    )
    .replace(
      DYNAMIC_LINK_WITH_CLOSE_RE,
      (_m, dq?: string, sq?: string, bare?: string) =>
        `\n${unwrapLinkFilter(dq ?? sq ?? bare ?? "")}\n`,
    )
    .replace(
      /\[url=(?:"([^"]+)"|'([^']+)'|([^\]]+))\]([\s\S]*?)\[\/url\]/gi,
      (
        _m,
        dq: string | undefined,
        sq: string | undefined,
        bare: string | undefined,
        label: string,
      ) => formatLink(dq ?? sq ?? bare ?? "", label),
    );
}

function convertBbcodeFormatting(input: string): string {
  let text = input;

  for (let [tag, marker] of INLINE_BBCODE)
    text = text.replace(
      new RegExp(`\\[${tag}\\]([\\s\\S]*?)\\[\\/${tag}\\]`, "gi"),
      (_m, inner: string) => wrapInline(marker, inner),
    );

  return text
    .replace(/\[h([1-6])\]([\s\S]*?)\[\/h\1\]/gi, (_m, level: string, inner: string) => {
      let heading = inner.trim();

      if (!heading) return "\n";

      return Number(level) <= 3 ? `\n\n### ${heading}\n\n` : `\n\n**${heading}**\n\n`;
    })
    .replace(/\[\*\]\s*(?:\[p\]\s*)?/gi, "\n- ")
    .replace(/\[\/p\]\s*\[\/\*\]|\[\/\*\]/gi, "")
    .replace(/\[\/?(?:list|olist|p)\]/gi, "\n\n");
}

function stripRemainingBbcode(text: string): string {
  let closingTags = new Set(
    [...text.matchAll(/\[\/([a-z][a-z0-9_-]*)\]/gi)].map((m) => m[1].toLowerCase()),
  );

  return text.replace(
    /\[(\/?)([a-z][a-z0-9_-]*)((?:=|\s+[a-z][a-z0-9_-]*=)[^\]]*)?\](?!\()/gi,
    (match, slash: string, name: string, attrs?: string) => {
      let lower = name.toLowerCase();

      if (slash || attrs || lower === "hr" || closingTags.has(lower)) return "\n";

      return match;
    },
  );
}

function convertHtmlAndEntities(text: string): string {
  return text
    .replace(
      /<a\b[^>]*\bhref=(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi,
      (
        _m,
        dq: string | undefined,
        sq: string | undefined,
        bare: string | undefined,
        label: string,
      ) => formatLink(dq ?? sq ?? bare ?? "", label),
    )
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(nbsp|amp|lt|gt|quot|#39|apos);|\u00a0/gi, (_m, name?: string) =>
      name ? HTML_ENTITIES[name.toLowerCase()] : " ",
    );
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{2,}(- )/g, "\n$1")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function formatLink(rawHref: string, rawLabel: string): string {
  let href = unwrapLinkFilter(rawHref);
  let text = rawLabel.trim();

  if (!text) return href;

  if (HTTP_URL_RE.test(href) && text !== href && !text.includes("\n")) return `[${text}](${href})`;

  return text;
}

function unwrapLinkFilter(rawHref: string): string {
  let href = rawHref.trim().replace(/&amp;/gi, "&");

  if (!/^https?:\/\/steamcommunity\.com\/linkfilter/i.test(href)) return href;

  try {
    let parsed = new URL(href);
    let target = parsed.searchParams.get("u") ?? parsed.searchParams.get("url");

    if (target && HTTP_URL_RE.test(target)) return target;
  } catch {
    // Keep original href if malformed.
  }

  return href;
}

function wrapInline(marker: string, text: string): string {
  let trimmed = text.trim();

  if (!trimmed) return "";

  let leading = text.startsWith(" ") ? " " : "";
  let trailing = text.endsWith(" ") ? " " : "";

  return `${leading}${marker}${trimmed}${marker}${trailing}`;
}
