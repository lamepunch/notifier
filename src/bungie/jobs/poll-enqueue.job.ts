import { Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";
import { InjectQueue } from "stratal/queue";
import type { IQueueSender } from "stratal/queue";

import { PollEnqueueJob } from "@/poll-enqueue.job";
import { BungieSubscriptionRepository } from "@/bungie/subscription.repository";
import type { BungiePollJob } from "@/types/bungie";

/**
 * Enqueues Bungie.net news polling for all active Bungie feed subscriptions.
 */
@Transient()
export class BungiePollEnqueueJob extends PollEnqueueJob<string, BungiePollJob> {
  protected readonly messageType = "bungie.poll";

  constructor(
    @InjectQueue("poll") polls: IQueueSender,
    @inject(BungieSubscriptionRepository)
    private readonly subscriptions: BungieSubscriptionRepository,
    @inject(LOGGER_TOKENS.LoggerService) logger: LoggerService,
  ) {
    super(polls, logger);
  }

  protected async listTargetIds(): Promise<string[]> {
    return (await this.subscriptions.listActive()).map((sub) => sub.id);
  }

  protected buildPayload(feedId: string): BungiePollJob {
    return { feedId };
  }

  protected logQueued(feedId: string, source: string): void {
    this.logger.info("Bungie polling feed queued", { feedId, source });
  }
}
