import { DI_TOKENS, Singleton, inject } from "stratal/di";
import type { StratalEnv } from "stratal";
import { HttpException } from "stratal/errors";

import { STEAM_PREFIX, steamNewsSentKey } from "@/kv";
import { SubscriptionRepository } from "@/subscription.repository";
import type { SteamAppMetadata, SteamSubscription } from "@/types/steam";

/**
 * KV access for Steam subscriptions (`steam:{appId}`) and per-announcement
 * dedup markers (`steam_news_sent:{appId}:{gid}`).
 */
@Singleton()
export class SteamSubscriptionRepository extends SubscriptionRepository<number, SteamSubscription> {
  protected readonly prefix = STEAM_PREFIX;

  constructor(@inject(DI_TOKENS.CloudflareEnv) env: StratalEnv) {
    super(env);
  }

  /**
   * Returns the updated record, or null when the app is unknown.
   * Summarization defaults to enabled: disabling stores `false`, while enabling
   * deletes the field. Read-modify-write, not atomic.
   */
  setSummarize(appId: number, enabled: boolean): Promise<SteamSubscription | null> {
    return this.update(appId, (existing) => {
      let record: SteamSubscription = { ...existing };

      if (enabled) delete record.summarize;
      else record.summarize = false;

      return record;
    });
  }

  /**
   * Store a freshly looked-up Steam app as active, preserving `createdAt`, `channel`,
   * and `summarize` from any existing record unless explicitly overridden.
   */
  async upsert(
    found: SteamAppMetadata,
    channel?: string,
    summarize?: boolean,
  ): Promise<SteamSubscription> {
    let existing = await this.get(found.id);
    let resolvedChannel = channel || existing?.channel;

    if (!resolvedChannel)
      throw new HttpException(400, "channel is required for Steam subscriptions");

    let record: SteamSubscription = {
      id: found.id,
      name: found.name,
      url: found.url,
      active: true,
      channel: resolvedChannel,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    let headerImage = found.headerImage || existing?.headerImage;

    if (headerImage) record.headerImage = headerImage;

    let shouldSummarize = summarize ?? existing?.summarize;

    if (shouldSummarize === false) record.summarize = false;

    await this.save(record);
    return record;
  }

  /** True once an announcement has been posted to Discord. */
  hasSentNews(appId: number, gid: string): Promise<boolean> {
    return this.env.subs.get(steamNewsSentKey(appId, gid)).then((value) => value !== null);
  }

  /**
   * Stored without an expiration TTL because Steam's latest 3 news items can remain
   * in the API response for months; only key existence is checked (`published` aids debugging).
   */
  markNewsSent(appId: number, gid: string, published: string): Promise<void> {
    return this.env.subs.put(steamNewsSentKey(appId, gid), published);
  }
}
