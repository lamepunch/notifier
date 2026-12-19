import { Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";
import { InjectQueue } from "stratal/queue";
import type { IQueueSender } from "stratal/queue";

import { PollEnqueueJob } from "@/poll-enqueue.job";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";
import type { SteamPollJob } from "@/types/steam";

/**
 * Enqueues Steam News polling for all active Steam app subscriptions.
 */
@Transient()
export class SteamPollEnqueueJob extends PollEnqueueJob<number, SteamPollJob> {
  protected readonly messageType = "steam.poll";

  constructor(
    @InjectQueue("poll") polls: IQueueSender,
    @inject(SteamSubscriptionRepository)
    private readonly subscriptions: SteamSubscriptionRepository,
    @inject(LOGGER_TOKENS.LoggerService) logger: LoggerService,
  ) {
    super(polls, logger);
  }

  protected async listTargetIds(): Promise<number[]> {
    return (await this.subscriptions.listActive()).map((sub) => sub.id);
  }

  protected buildPayload(appId: number): SteamPollJob {
    return { appId };
  }

  protected logQueued(appId: number, source: string): void {
    this.logger.info("Steam polling app queued", { appId, source });
  }
}
