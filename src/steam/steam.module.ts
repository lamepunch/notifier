import { Module } from "stratal/module";
import { QueueModule } from "stratal/queue";

import { DiscordModule } from "@/discord/discord.module";
import { SteamPollEnqueueJob } from "@/steam/jobs/poll-enqueue.job";
import { SteamNotificationService } from "@/steam/notifications.service";
import { SteamPollConsumer } from "@/steam/poll.consumer";
import { SteamPollingService } from "@/steam/polling.service";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";

@Module({
  imports: [DiscordModule, QueueModule.registerQueue("poll")],
  providers: [SteamNotificationService, SteamPollingService, SteamSubscriptionRepository],
  consumers: [SteamPollConsumer],
  jobs: [SteamPollEnqueueJob],
})
export class SteamModule {}
