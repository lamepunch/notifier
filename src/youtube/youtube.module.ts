import { Module } from "stratal/module";
import { QueueModule } from "stratal/queue";

import { DiscordModule } from "@/discord/discord.module";
import { YouTubeApiService } from "@/youtube/api.service";
import { DailyYouTubeRefreshJob } from "@/youtube/jobs/daily-refresh.job";
import { YouTubePollEnqueueJob } from "@/youtube/jobs/poll-enqueue.job";
import { YouTubeNotificationService } from "@/youtube/notifications.service";
import { YouTubePollConsumer } from "@/youtube/poll.consumer";
import { YouTubeSubscriptionRepository } from "@/youtube/subscription.repository";
import { YouTubeWebhooksController } from "@/youtube/webhooks.controller";
import { WebSubConsumer } from "@/youtube/websub.consumer";
import { WebSubService } from "@/youtube/websub.service";

@Module({
  imports: [DiscordModule, QueueModule.registerQueue("websub"), QueueModule.registerQueue("poll")],
  providers: [
    YouTubeApiService,
    YouTubeNotificationService,
    WebSubService,
    YouTubeSubscriptionRepository,
  ],
  controllers: [YouTubeWebhooksController],
  consumers: [WebSubConsumer, YouTubePollConsumer],
  jobs: [DailyYouTubeRefreshJob, YouTubePollEnqueueJob],
})
export class YouTubeModule {}
