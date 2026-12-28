import { NodeHtmlMarkdown } from "node-html-markdown";

export interface HtmlFormatOptions {
  /** Optional hook to unwrap redirect URLs (e.g. Steam's linkfilter). */
  unwrapHref?: (rawHref: string) => string;
}

/**
 * Convert HTML article content (such as Bungie.net's `HtmlContent`) to clean
 * Discord Markdown using `node-html-markdown`.
 */
export function formatHtmlMarkdown(raw: string, options?: HtmlFormatOptions): string {
  return normalizeWhitespace(convertHtmlAndEntities(raw, options));
}

/**
 * Parse HTML into Markdown with `node-html-markdown`, ignoring non-text tags
 * and optionally unwrapping link URLs (e.g. Steam's linkfilter).
 */
export function convertHtmlAndEntities(text: string, options?: HtmlFormatOptions): string {
  if (!text) return "";

  let unwrapHref = options?.unwrapHref;
  let customTranslators = undefined;

  if (unwrapHref)
    customTranslators = {
      a: ({ node }: { node: { getAttribute(name: string): string | undefined } }) => {
        let rawHref = node.getAttribute("href");

        if (!rawHref) return {};

        return {
          postprocess: ({ content }: { content: string }) => {
            let href = unwrapHref(rawHref.trim());
            let label = content.trim();

            if (!label) return href;

            if (/^https?:\/\//i.test(href) && label !== href && !label.includes("\n"))
              return `[${label}](${href})`;

            return label;
          },
        };
      },
    };

  let nhm = new NodeHtmlMarkdown(
    {
      bulletMarker: "-",
      ignore: ["iframe", "script", "style", "img", "svg"],
    },
    customTranslators,
  );

  return nhm.translate(text);
}

/** Collapse excess spaces and blank lines left behind by markup conversion. */
export function normalizeWhitespace(text: string): string {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{2,}(- )/g, "\n$1")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
