import { DI_TOKENS, Singleton, inject } from "stratal/di";
import type { StratalEnv } from "stratal";
import { HttpException } from "stratal/errors";

import { BUNGIE_PREFIX, bungieNewsSentKey } from "@/kv";
import { NewsSubscriptionRepository } from "@/news/subscription.repository";
import type { BungieFeedMetadata, BungieSubscription } from "@/types/bungie";

/**
 * KV access for Bungie.net feed subscriptions (`bungie:{feedId}`) and
 * per-article dedup markers (`bungie_news_sent:{feedId}:{articleId}`).
 */
@Singleton()
export class BungieSubscriptionRepository extends NewsSubscriptionRepository<
  string,
  BungieSubscription
> {
  protected readonly prefix = BUNGIE_PREFIX;

  constructor(@inject(DI_TOKENS.CloudflareEnv) env: StratalEnv) {
    super(env);
  }

  protected sentKey(feedId: string, articleId: string): string {
    return bungieNewsSentKey(feedId, articleId);
  }

  /**
   * Store a Bungie.net feed subscription as active, preserving `createdAt`,
   * `channel`, and `summarize` unless explicitly overridden.
   */
  async upsert(
    found: BungieFeedMetadata,
    channel?: string,
    summarize?: boolean,
  ): Promise<BungieSubscription> {
    let existing = await this.get(found.id);
    let resolvedChannel = channel || existing?.channel;

    if (!resolvedChannel)
      throw new HttpException(400, "channel is required for Bungie subscriptions");

    let record: BungieSubscription = {
      id: found.id,
      name: found.name,
      url: found.url,
      active: true,
      channel: resolvedChannel,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    let shouldSummarize = summarize ?? existing?.summarize;

    if (shouldSummarize === false) record.summarize = false;

    await this.save(record);
    return record;
  }
}
