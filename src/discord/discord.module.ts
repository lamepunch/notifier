import { Module } from "stratal/module";

import { ChannelAliasRepository } from "@/discord/channel-alias.repository";
import { DiscordService } from "@/discord/discord.service";

@Module({ providers: [ChannelAliasRepository, DiscordService] })
export class DiscordModule {}
