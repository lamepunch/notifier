import { Module } from "stratal/module";
import { QueueModule } from "stratal/queue";

import { DiscordModule } from "@/discord/discord.module";
import { NewsModule } from "@/news/news.module";
import { SteamApiService } from "@/steam/api.service";
import { SteamPollEnqueueJob } from "@/steam/jobs/poll-enqueue.job";
import { SteamNotificationService } from "@/steam/notifications.service";
import { SteamPollConsumer } from "@/steam/poll.consumer";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";

@Module({
  imports: [DiscordModule, NewsModule, QueueModule.registerQueue("poll")],
  providers: [SteamApiService, SteamNotificationService, SteamSubscriptionRepository],
  consumers: [SteamPollConsumer],
  jobs: [SteamPollEnqueueJob],
})
export class SteamModule {}
