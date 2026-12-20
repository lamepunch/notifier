import { Transient, inject } from "stratal/di";
import type { IQueueConsumer, QueueMessage } from "stratal/queue";

import { SteamApiService } from "@/steam/api.service";
import { SteamNotificationService } from "@/steam/notifications.service";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";
import type { SteamPollJob } from "@/types/steam";

@Transient()
export class SteamPollConsumer implements IQueueConsumer<SteamPollJob> {
  readonly messageTypes = ["steam.poll"];

  constructor(
    @inject(SteamApiService)
    private readonly api: SteamApiService,
    @inject(SteamNotificationService)
    private readonly notifications: SteamNotificationService,
    @inject(SteamSubscriptionRepository)
    private readonly subscriptions: SteamSubscriptionRepository,
  ) {}

  async handle(message: QueueMessage<SteamPollJob>): Promise<void> {
    let { appId } = message.payload;
    let sub = await this.subscriptions.get(appId);

    if (!sub?.active) return;

    for (let item of await this.api.fetchNews(appId))
      await this.notifications.notifyIfNewSteamNews(item, sub);
  }
}
