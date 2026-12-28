import { DI_TOKENS, Singleton, inject } from "stratal/di";
import type { StratalEnv } from "stratal";
import { HttpException } from "stratal/errors";

import { STEAM_PREFIX, steamNewsSentKey } from "@/kv";
import { NewsSubscriptionRepository } from "@/news/subscription.repository";
import type { SteamAppMetadata, SteamSubscription } from "@/types/steam";

/**
 * KV access for Steam subscriptions (`steam:{appId}`) and per-announcement
 * dedup markers (`steam_news_sent:{appId}:{gid}`).
 */
@Singleton()
export class SteamSubscriptionRepository extends NewsSubscriptionRepository<
  number,
  SteamSubscription
> {
  protected readonly prefix = STEAM_PREFIX;

  constructor(@inject(DI_TOKENS.CloudflareEnv) env: StratalEnv) {
    super(env);
  }

  protected sentKey(appId: number, gid: string): string {
    return steamNewsSentKey(appId, gid);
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
}
