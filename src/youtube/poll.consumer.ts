import type { StratalExecutionContext } from "stratal";
import { DI_TOKENS, Transient, inject } from "stratal/di";
import type { IQueueConsumer, QueueMessage } from "stratal/queue";

import type { YouTubePollJob } from "@/types/youtube";
import { YouTubeApiService } from "@/youtube/api.service";
import { YouTubeNotificationService } from "@/youtube/notifications.service";
import { YouTubeSubscriptionRepository } from "@/youtube/subscription.repository";

@Transient()
export class YouTubePollConsumer implements IQueueConsumer<YouTubePollJob> {
  readonly messageTypes = ["youtube.poll"];

  constructor(
    @inject(DI_TOKENS.ExecutionContext)
    private readonly ctx: StratalExecutionContext,
    @inject(YouTubeApiService)
    private readonly api: YouTubeApiService,
    @inject(YouTubeNotificationService)
    private readonly notifications: YouTubeNotificationService,
    @inject(YouTubeSubscriptionRepository)
    private readonly subscriptions: YouTubeSubscriptionRepository,
  ) {}

  async handle(message: QueueMessage<YouTubePollJob>): Promise<void> {
    let { channelId } = message.payload;
    let sub = await this.subscriptions.get(channelId);

    if (!sub?.active || (sub.polling !== true && sub.pollingMembers !== true)) return;

    if (sub.polling === true)
      for (let video of await this.api.fetchUploadsPlaylistVideos(channelId))
        await this.notifications.notifyIfNewYouTubeVideo(video, this.ctx);

    if (sub.pollingMembers === true)
      for (let video of await this.api.fetchMembersOnlyPlaylistVideos(channelId))
        await this.notifications.notifyIfNewYouTubeVideo(video, this.ctx);
  }
}
