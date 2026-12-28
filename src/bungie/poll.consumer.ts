import { Transient, inject } from "stratal/di";
import type { IQueueConsumer, QueueMessage } from "stratal/queue";

import { BungieApiService } from "@/bungie/api.service";
import { BungieNotificationService } from "@/bungie/notifications.service";
import { BungieSubscriptionRepository } from "@/bungie/subscription.repository";
import type { BungiePollJob } from "@/types/bungie";

@Transient()
export class BungiePollConsumer implements IQueueConsumer<BungiePollJob> {
  readonly messageTypes = ["bungie.poll"];

  constructor(
    @inject(BungieApiService)
    private readonly api: BungieApiService,
    @inject(BungieNotificationService)
    private readonly notifications: BungieNotificationService,
    @inject(BungieSubscriptionRepository)
    private readonly subscriptions: BungieSubscriptionRepository,
  ) {}

  async handle(message: QueueMessage<BungiePollJob>): Promise<void> {
    let { feedId } = message.payload;
    let sub = await this.subscriptions.get(feedId);

    if (!sub?.active) return;

    for (let item of await this.api.fetchNews(feedId))
      await this.notifications.notifyIfNewBungieNews(item, sub);
  }
}
