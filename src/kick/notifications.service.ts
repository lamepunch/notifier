import { Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";

import { DiscordService } from "@/discord/discord.service";
import { KickSubscriptionRepository } from "@/kick/subscription.repository";
import type { LivestreamStatusUpdated } from "@/types/kick";

const KICK_EMBED_COLOR = 1_752_220;

@Transient()
export class KickNotificationService {
  constructor(
    @inject(DiscordService) private readonly discord: DiscordService,
    @inject(KickSubscriptionRepository) private readonly subscriptions: KickSubscriptionRepository,
    @inject(LOGGER_TOKENS.LoggerService) private readonly logger: LoggerService,
  ) {}

  async notifyLive(data: LivestreamStatusUpdated): Promise<void> {
    let { broadcaster, title } = data;
    let userId = broadcaster.user_id;
    let slug = broadcaster.channel_slug;

    let url = `https://kick.com/${slug}`;
    let sub = await this.subscriptions.get(userId);

    // If sub doesn't exist or is inactive, stop processing webhook early
    if (!sub || !sub.active) {
      this.logger.info("Unknown or inactive Kick subscription received", {
        userId,
      });

      return;
    }

    let { channel, links, mentions } = sub;

    let description = `:link: [Kick](${url})`;

    if (links)
      description +=
        " · " +
        Object.entries(links)
          .map(([name, link]) => `[${name[0].toUpperCase() + name.slice(1)}](${link})`)
          .join(" · ");

    let content = ":red_circle: Stream has gone live!";

    if (mentions) content = mentions.map((id) => `<@${id}>`).join(" ") + " " + content;

    let message = {
      content,
      embeds: [
        {
          title: `:arrow_right: ${title}`,
          description,
          author: {
            name: broadcaster.username,
            icon_url: broadcaster.profile_picture,
          },
          color: KICK_EMBED_COLOR,
        },
      ],
    };

    this.logger.info("Discord message constructed", { content: message });

    await this.discord.sendMessage("kick", message, channel);
  }
}
