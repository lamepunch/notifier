import { DI_TOKENS, Transient, inject } from "stratal/di";
import type { StratalEnv } from "stratal";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";
import type { RESTPostAPIChannelMessageJSONBody } from "discord-api-types/v10";

import type { Provider } from "@/types";
import { ChannelAliasRepository } from "@/discord/channel-alias.repository";

@Transient()
export class DiscordService {
  constructor(
    @inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv,
    @inject(LOGGER_TOKENS.LoggerService) private readonly logger: LoggerService,
    @inject(ChannelAliasRepository) private readonly channels: ChannelAliasRepository,
  ) {}

  /** Returns where the message was posted, or undefined if Discord rejected it. */
  async sendMessage(
    provider: Provider,
    message: RESTPostAPIChannelMessageJSONBody,
    channel?: string,
  ): Promise<{ channelId: string; messageId: string } | undefined> {
    let resolvedChannelId: string | undefined;

    if (channel) {
      let resolved = await this.channels.resolve(channel);

      if (!resolved) {
        this.logger.error("Unknown Discord channel alias", { provider, channel });
        throw new Error(`Unknown Discord channel alias: ${channel}`);
      }

      resolvedChannelId = resolved;
    } else if (provider === "kick") {
      resolvedChannelId = this.env.DISCORD_DEFAULT_CHANNEL;
    } else if (provider === "youtube") {
      resolvedChannelId = this.env.DISCORD_DEFAULT_YOUTUBE_CHANNEL;
    }

    if (!resolvedChannelId) throw new Error(`No Discord channel configured for ${provider}`);

    let response = await fetch(
      `https://discord.com/api/v10/channels/${resolvedChannelId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bot ${this.env.DISCORD_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(message),
      },
    );

    if (!response.ok) {
      this.logger.error("Discord API request failed", {
        channelId: resolvedChannelId,
        body: await response.text(),
      });
      return undefined;
    }

    let { id } = await response.json<{ id: string }>();

    return { channelId: resolvedChannelId, messageId: id };
  }
}
