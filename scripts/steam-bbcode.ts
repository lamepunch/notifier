#!/usr/bin/env node

import { parseArgs } from "node:util";

import {
  extractEmbeddedLinks,
  extractFirstImageUrl,
  formatSteamMarkdown,
} from "../src/steam/bbcode.ts";

const STEAM_NEWS_URL = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/";
const MAX_VERBATIM_CHARS = 1_000;

interface SteamNewsApiItem {
  gid?: string;
  title?: string;
  url?: string;
  date?: number;
  contents?: string;
  tags?: string[];
}

interface SteamNewsApiResponse {
  appnews?: {
    newsitems?: SteamNewsApiItem[];
  };
}

interface ParsedTarget {
  appId: number;
  postId?: string;
}

const USAGE = `Usage:
  node scripts/steam-bbcode.ts <appId | steamUrl> [--count N] [--gid ID] [--raw]
  node scripts/steam-bbcode.ts --stdin [--raw]

Examples:
  node scripts/steam-bbcode.ts 294100
  node scripts/steam-bbcode.ts 294100 --count 5
  node scripts/steam-bbcode.ts https://store.steampowered.com/news/app/294100/view/123456
  node scripts/steam-bbcode.ts 294100 --gid 123456 --raw
  pbpaste | node scripts/steam-bbcode.ts --stdin`;

async function main(): Promise<void> {
  let { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      count: { type: "string", short: "n" },
      gid: { type: "string" },
      raw: { type: "boolean", short: "r", default: false },
      stdin: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help || (!values.stdin && positionals.length === 0)) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }

  if (values.stdin) {
    let raw = await readStdin();

    printParsed("stdin", raw, values.raw);
    return;
  }

  let target = parseTarget(positionals[0]);
  let targetId = values.gid ?? target.postId;
  let count = targetId ? 50 : parseCount(values.count);
  let items = await fetchSteamNews(target.appId, count);

  if (targetId) {
    let matched = items.find((item) => item.gid === targetId || item.url?.includes(targetId));

    if (!matched) {
      console.error(
        `No announcement matching "${targetId}" in the latest ${items.length} posts for app ${target.appId}.`,
      );
      process.exit(1);
    }

    items = [matched];
  }

  if (items.length === 0) {
    console.error(`No steam_community_announcements found for app ${target.appId}.`);
    process.exit(1);
  }

  for (let [index, item] of items.entries()) {
    if (index > 0) console.log(`\n${"=".repeat(80)}\n`);

    let published = typeof item.date === "number" ? new Date(item.date * 1_000).toISOString() : "?";

    console.log(`Title:     ${item.title ?? "(untitled)"}`);
    console.log(`GID:       ${item.gid ?? "?"}`);
    console.log(`Published: ${published}`);
    console.log(`URL:       ${item.url ?? "?"}`);

    if (item.tags && item.tags.length > 0) console.log(`Tags:      ${item.tags.join(", ")}`);

    printParsed(item.title ?? "post", item.contents ?? "", values.raw);
  }
}

function printParsed(_label: string, raw: string, showRaw: boolean): void {
  let markdown = formatSteamMarkdown(raw);
  let imageUrl = extractFirstImageUrl(raw);
  let embeddedLinks = extractEmbeddedLinks(raw);
  let mode = markdown.length <= MAX_VERBATIM_CHARS ? "verbatim" : "summarize";
  let brackets = findRemainingBrackets(markdown);

  console.log(`Image:     ${imageUrl ?? "(none)"}`);

  if (embeddedLinks.length > 0) console.log(`Embedded:  ${embeddedLinks.join(", ")}`);

  console.log(`Length:    ${raw.length} raw -> ${markdown.length} markdown (${mode})`);

  if (brackets.length > 0) console.log(`Brackets:  ${brackets.join(", ")}`);

  if (showRaw) {
    console.log("\n--- RAW BBCODE ---");
    console.log(raw);
  }

  console.log("\n--- PARSED MARKDOWN ---");
  console.log(markdown);
}

function findRemainingBrackets(markdown: string): string[] {
  let found = new Set<string>();

  for (let match of markdown.matchAll(/\[[^\]\n]+\](?!\()/g)) found.add(match[0]);

  return [...found].slice(0, 15);
}

function parseTarget(input: string): ParsedTarget {
  let value = input.trim();

  if (/^\d+$/.test(value)) return { appId: Number(value) };

  let newsMatch = value.match(
    /(?:store\.steampowered\.com\/news\/app|steamcommunity\.com\/games)\/(\d+)\/(?:view|announcements\/detail)\/(\d+)/i,
  );

  if (newsMatch) return { appId: Number(newsMatch[1]), postId: newsMatch[2] };

  let appMatch = value.match(
    /(?:store\.steampowered\.com\/(?:(?:feeds\/)?news\/)?app|steamcommunity\.com\/app)\/(\d+)/i,
  );

  if (appMatch) return { appId: Number(appMatch[1]) };

  console.error(`Could not parse Steam app id or announcement URL from: ${input}`);
  process.exit(1);
}

function parseCount(raw?: string): number {
  if (!raw) return 3;

  let parsed = Number(raw);

  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 100) {
    console.error(`--count must be an integer between 1 and 100 (got "${raw}")`);
    process.exit(1);
  }

  return parsed;
}

async function fetchSteamNews(appId: number, count: number): Promise<SteamNewsApiItem[]> {
  let params = new URLSearchParams({
    appid: String(appId),
    count: String(count),
    maxlength: "0",
    feeds: "steam_community_announcements",
  });
  let response = await fetch(`${STEAM_NEWS_URL}?${params}`, {
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    console.error(`Steam API failed: ${response.status} ${await response.text()}`);
    process.exit(1);
  }

  let data = (await response.json()) as SteamNewsApiResponse;

  return data.appnews?.newsitems ?? [];
}

async function readStdin(): Promise<string> {
  let chunks: Buffer[] = [];

  for await (let chunk of process.stdin)
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);

  return Buffer.concat(chunks).toString("utf8");
}

await main();
