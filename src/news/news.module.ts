import { Module } from "stratal/module";

import { DiscordModule } from "@/discord/discord.module";
import { NewsAiService } from "@/news/ai.service";
import { NewsNotificationService } from "@/news/notifications.service";

@Module({
  imports: [DiscordModule],
  providers: [NewsAiService, NewsNotificationService],
})
export class NewsModule {}
