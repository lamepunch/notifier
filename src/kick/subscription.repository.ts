import { DI_TOKENS, Singleton, inject } from "stratal/di";
import type { StratalEnv } from "stratal";

import { KICK_PREFIX } from "@/kv";
import { SubscriptionRepository } from "@/subscription.repository";
import type { KickSubscription } from "@/types/kick";

/**
 * KV access for Kick subscriptions (`kick:{user_id}`).
 */
@Singleton()
export class KickSubscriptionRepository extends SubscriptionRepository<number, KickSubscription> {
  protected readonly prefix = KICK_PREFIX;

  constructor(@inject(DI_TOKENS.CloudflareEnv) env: StratalEnv) {
    super(env);
  }

  /**
   * Store a freshly looked-up Kick channel as active, keeping `channel`, `links`,
   * and `mentions` from any existing record unless overridden.
   */
  async upsert(found: KickSubscription, channel?: string): Promise<KickSubscription> {
    let existing = await this.get(found.id);
    let record: KickSubscription = { id: found.id, slug: found.slug, active: true };

    record.channel = channel || found.channel || existing?.channel;
    record.links = found.links || existing?.links;
    record.mentions = found.mentions || existing?.mentions;

    if (!record.channel) delete record.channel;

    if (!record.links) delete record.links;

    if (!record.mentions) delete record.mentions;

    await this.save(record);
    return record;
  }
}
