import { Module } from "stratal/module";

import { DiscordModule } from "@/discord/discord.module";
import { KickApiService } from "@/kick/api.service";
import { KickNotificationService } from "@/kick/notifications.service";
import { KickSubscriptionRepository } from "@/kick/subscription.repository";
import { KickWebhooksController } from "@/kick/webhooks.controller";

@Module({
  imports: [DiscordModule],
  providers: [KickApiService, KickNotificationService, KickSubscriptionRepository],
  controllers: [KickWebhooksController],
})
export class KickModule {}
