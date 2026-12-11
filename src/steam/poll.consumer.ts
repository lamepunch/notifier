import { Transient, inject } from "stratal/di";
import type { IQueueConsumer, QueueMessage } from "stratal/queue";

import type { SteamPollJob } from "@/types/steam";
import { SteamNotificationService } from "@/steam/notifications.service";
import { SteamPollingService } from "@/steam/polling.service";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";

@Transient()
export class SteamPollConsumer implements IQueueConsumer<SteamPollJob> {
  readonly messageTypes = ["steam.poll"];

  constructor(
    @inject(SteamPollingService)
    private readonly polling: SteamPollingService,
    @inject(SteamNotificationService)
    private readonly notifications: SteamNotificationService,
    @inject(SteamSubscriptionRepository)
    private readonly subscriptions: SteamSubscriptionRepository,
  ) {}

  async handle(message: QueueMessage<SteamPollJob>): Promise<void> {
    let { appId } = message.payload;
    let sub = await this.subscriptions.get(appId);

    if (!sub?.active) return;

    for (let item of await this.polling.fetchNews(appId))
      await this.notifications.notifyIfNewSteamNews(item, sub);
  }
}
