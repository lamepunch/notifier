import { Module } from "stratal/module";
import { QueueModule } from "stratal/queue";

import { AdminModule } from "@/admin/admin.module";
import { BungieModule } from "@/bungie/bungie.module";
import { DiscordModule } from "@/discord/discord.module";
import { KickModule } from "@/kick/kick.module";
import { PollConsumer } from "@/poll.consumer";
import { SteamModule } from "@/steam/steam.module";
import { YouTubeModule } from "@/youtube/youtube.module";

@Module({
  imports: [
    QueueModule.forRootAsync({
      inject: [],
      useFactory: () => ({
        provider: "cloudflare",
        store: { binding: "queue" },
        maxRetries: 3,
      }),
    }),
    AdminModule,
    BungieModule,
    DiscordModule,
    KickModule,
    SteamModule,
    YouTubeModule,
  ],
  consumers: [PollConsumer],
})
export class AppModule {}
