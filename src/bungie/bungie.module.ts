import { Module } from "stratal/module";
import { QueueModule } from "stratal/queue";

import { BungieApiService } from "@/bungie/api.service";
import { BungiePollEnqueueJob } from "@/bungie/jobs/poll-enqueue.job";
import { BungieNotificationService } from "@/bungie/notifications.service";
import { BungiePollConsumer } from "@/bungie/poll.consumer";
import { BungieSubscriptionRepository } from "@/bungie/subscription.repository";
import { DiscordModule } from "@/discord/discord.module";
import { NewsModule } from "@/news/news.module";

@Module({
  imports: [DiscordModule, NewsModule, QueueModule.registerQueue("poll")],
  providers: [BungieApiService, BungieNotificationService, BungieSubscriptionRepository],
  consumers: [BungiePollConsumer],
  jobs: [BungiePollEnqueueJob],
})
export class BungieModule {}
