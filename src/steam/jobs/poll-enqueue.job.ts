import type { CronJob, ScheduledController } from "stratal/cron";
import { Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";
import { InjectQueue } from "stratal/queue";
import type { IQueueSender } from "stratal/queue";

import { SteamSubscriptionRepository } from "@/steam/subscription.repository";

/**
 * Enqueues Steam News polling for all active Steam app subscriptions.
 */
@Transient()
export class SteamPollEnqueueJob implements CronJob {
  static schedule = "0 0-4,13-23 * * *";

  constructor(
    @InjectQueue("poll") private readonly polls: IQueueSender,
    @inject(SteamSubscriptionRepository)
    private readonly subscriptions: SteamSubscriptionRepository,
    @inject(LOGGER_TOKENS.LoggerService)
    private readonly logger: LoggerService,
  ) {}

  async execute(_controller: ScheduledController): Promise<void> {
    await this.enqueuePolls("cron");
  }

  poll(appId: number, source = "admin"): Promise<void> {
    this.logger.info("Steam polling app queued", { appId, source });
    return this.polls.dispatch({
      type: "steam.poll",
      payload: { appId },
      metadata: { idempotencyKey: crypto.randomUUID() },
    });
  }

  async enqueuePolls(source = "cron"): Promise<{ count: number }> {
    let selected = await this.subscriptions.listActive();

    for (let sub of selected) await this.poll(sub.id, source);

    return { count: selected.length };
  }
}
