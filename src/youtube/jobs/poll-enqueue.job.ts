import { Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";
import { InjectQueue } from "stratal/queue";
import type { IQueueSender } from "stratal/queue";

import { PollEnqueueJob } from "@/poll-enqueue.job";
import type { YouTubePollJob } from "@/types/youtube";
import { YouTubeSubscriptionRepository } from "@/youtube/subscription.repository";

/**
 * Enqueues the polling fallback for active YouTube channels with WebSub issues.
 */
@Transient()
export class YouTubePollEnqueueJob extends PollEnqueueJob<string, YouTubePollJob> {
  protected readonly messageType = "youtube.poll";

  constructor(
    @InjectQueue("poll") polls: IQueueSender,
    @inject(YouTubeSubscriptionRepository)
    private readonly subscriptions: YouTubeSubscriptionRepository,
    @inject(LOGGER_TOKENS.LoggerService) logger: LoggerService,
  ) {
    super(polls, logger);
  }

  // Queue active YouTube channels using WebSub polling fallback or members-only polling.
  protected async listTargetIds(): Promise<string[]> {
    return (await this.subscriptions.listActive())
      .filter((sub) => sub.polling === true || sub.pollingMembers === true)
      .map((sub) => sub.id);
  }

  protected buildPayload(channelId: string): YouTubePollJob {
    return { channelId };
  }

  protected logQueued(channelId: string, source: string): void {
    this.logger.info("YouTube polling channel queued", { channelId, source });
  }
}
