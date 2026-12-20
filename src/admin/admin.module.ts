import { Module } from "stratal/module";
import { Router, type RouteConfigurable } from "stratal/router";

import { AdminAuthMiddleware } from "@/admin/admin-auth.middleware";
import { AdminChannelsController } from "@/admin/channels.controller";
import { AdminChannelsService } from "@/admin/channels.service";
import { AdminSteamController } from "@/admin/steam.controller";
import { AdminSteamService } from "@/admin/steam.service";
import { AdminSubscriptionsController } from "@/admin/subscriptions.controller";
import { AdminSubscriptionsService } from "@/admin/subscriptions.service";
import { AdminYouTubeController } from "@/admin/youtube.controller";
import { AdminYouTubeService } from "@/admin/youtube.service";
import { DiscordModule } from "@/discord/discord.module";
import { KickModule } from "@/kick/kick.module";
import { SteamModule } from "@/steam/steam.module";
import { YouTubeModule } from "@/youtube/youtube.module";

@Module({
  imports: [DiscordModule, KickModule, SteamModule, YouTubeModule],
  providers: [
    AdminAuthMiddleware,
    AdminChannelsService,
    AdminSteamService,
    AdminSubscriptionsService,
    AdminYouTubeService,
  ],
  controllers: [
    AdminChannelsController,
    AdminSubscriptionsController,
    AdminYouTubeController,
    AdminSteamController,
  ],
})
export class AdminModule implements RouteConfigurable {
  configureRoutes(router: Router): void {
    router.middleware(AdminAuthMiddleware);
  }
}
