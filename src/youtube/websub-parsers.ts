import XMLParser from "@nodable/flexible-xml-parser";

import type { YouTubeFeed, YouTubeVideo } from "@/types/youtube";

/**
 * Parse the WebSub XML request body into YouTubeVideo objects.
 */
export function parseYouTubeFeed(xml: string): YouTubeVideo[] {
  let parser = new XMLParser();
  let feed = parser.parse(xml) as YouTubeFeed;
  let entries = feed.feed?.entry;

  if (!entries) return [];

  let entryArray = Array.isArray(entries) ? entries : [entries];
  let videos: YouTubeVideo[] = [];

  for (let entry of entryArray) {
    let videoId = entry["yt:videoId"];
    let channelId = entry["yt:channelId"];
    let title = entry.title;
    let published = entry.published;
    let updated = entry.updated;

    if (!videoId || !title || !channelId) continue;

    videos.push({
      videoId,
      title,
      channelId,
      channelName: "YouTube",
      published: published || updated || "",
      updated: updated || published || "",
      videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
    });
  }

  return videos;
}

/**
 * Scrape `<dt>label</dt><dd>value</dd>` pairs from the WebSub hub's
 * subscription-details HTML page; "n/a" values normalize to null.
 */
export async function parseHubDetailsHtml(response: Response): Promise<Map<string, string | null>> {
  let fields = new Map<string, string | null>();
  let label = "";
  let buffer = "";

  // ponytail: HTML scrape, breaks if Google changes the page layout
  await new HTMLRewriter()
    .on("dt, dd", {
      element(el) {
        let isLabel = el.tagName === "dt";

        buffer = "";
        el.onEndTag(() => {
          let value = buffer.replace(/\s+/g, " ").trim();

          if (isLabel) label = value;
          else fields.set(label, value === "n/a" ? null : value);
        });
      },
      text(chunk) {
        buffer += chunk.text;
      },
    })
    .transform(response)
    .arrayBuffer();

  return fields;
}
