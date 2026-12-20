import { Transient, inject } from "stratal/di";
import type { IQueueConsumer, QueueMessage } from "stratal/queue";

import type { WebSubJob } from "@/types/youtube";
import { YouTubePollEnqueueJob } from "@/youtube/jobs/poll-enqueue.job";
import { YouTubeSubscriptionRepository } from "@/youtube/subscription.repository";
import { WebSubService } from "@/youtube/websub.service";

@Transient()
export class WebSubConsumer implements IQueueConsumer<WebSubJob> {
  readonly messageTypes = ["youtube.websub"];

  constructor(
    @inject(YouTubePollEnqueueJob) private readonly pollJob: YouTubePollEnqueueJob,
    @inject(YouTubeSubscriptionRepository)
    private readonly subscriptions: YouTubeSubscriptionRepository,
    @inject(WebSubService)
    private readonly webSub: WebSubService,
  ) {}

  async handle(message: QueueMessage<WebSubJob>) {
    let { channelId } = message.payload;
    let sub = await this.subscriptions.get(channelId);

    if (!sub?.active) return;

    try {
      await this.webSub.subscribe(channelId);
      sub.lastSubscribedAt = new Date().toISOString();
      await this.subscriptions.save(sub);
    } catch (error) {
      if (sub.polling !== true) {
        await this.subscriptions.setPolling(channelId, true);
        await this.pollJob.poll(channelId, "fallback");
      }

      throw error;
    }
  }
}
