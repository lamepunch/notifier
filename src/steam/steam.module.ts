import { Module } from "stratal/module";
import { QueueModule } from "stratal/queue";

import { DiscordModule } from "@/discord/discord.module";
import { SteamAiService } from "@/steam/ai.service";
import { SteamApiService } from "@/steam/api.service";
import { SteamPollEnqueueJob } from "@/steam/jobs/poll-enqueue.job";
import { SteamNotificationService } from "@/steam/notifications.service";
import { SteamPollConsumer } from "@/steam/poll.consumer";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";

@Module({
  imports: [DiscordModule, QueueModule.registerQueue("poll")],
  providers: [
    SteamAiService,
    SteamApiService,
    SteamNotificationService,
    SteamSubscriptionRepository,
  ],
  consumers: [SteamPollConsumer],
  jobs: [SteamPollEnqueueJob],
})
export class SteamModule {}
