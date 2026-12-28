import { SubscriptionRepository } from "@/subscription.repository";
import type { NewsSubscription } from "@/types/news";

/**
 * Shared KV repository base for feed-based news providers that support
 * per-subscription AI summarization and permanent per-article dedup markers.
 */
export abstract class NewsSubscriptionRepository<
  TId extends string | number,
  TRecord extends NewsSubscription<TId>,
> extends SubscriptionRepository<TId, TRecord> {
  protected abstract sentKey(subId: TId, itemId: string): string;

  /**
   * Returns the updated record, or null when the subscription is unknown.
   * Summarization defaults to enabled: disabling stores `false`, while enabling
   * deletes the field. Read-modify-write, not atomic.
   */
  setSummarize(id: TId, enabled: boolean): Promise<TRecord | null> {
    return this.update(id, (existing) => {
      let record: TRecord = { ...existing };

      if (enabled) delete record.summarize;
      else record.summarize = false;

      return record;
    });
  }

  /** True once an article has been posted to Discord. */
  hasSentNews(subId: TId, itemId: string): Promise<boolean> {
    return this.env.subs.get(this.sentKey(subId, itemId)).then((value) => value !== null);
  }

  /**
   * Stored without an expiration TTL because recent feed items can remain in
   * API responses for months; only key existence is checked (`published` aids debugging).
   */
  markNewsSent(subId: TId, itemId: string, published: string): Promise<void> {
    return this.env.subs.put(this.sentKey(subId, itemId), published);
  }
}
