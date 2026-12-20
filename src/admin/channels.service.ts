import { Transient, inject } from "stratal/di";
import { HttpException } from "stratal/errors";

import { ChannelAliasRepository, isValidChannelAlias } from "@/discord/channel-alias.repository";
import { KickSubscriptionRepository } from "@/kick/subscription.repository";
import { CHANNEL_PREFIX } from "@/kv";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";
import { YouTubeSubscriptionRepository } from "@/youtube/subscription.repository";

@Transient()
export class AdminChannelsService {
  constructor(
    @inject(ChannelAliasRepository)
    private readonly channels: ChannelAliasRepository,
    @inject(KickSubscriptionRepository)
    private readonly kick: KickSubscriptionRepository,
    @inject(YouTubeSubscriptionRepository)
    private readonly youtube: YouTubeSubscriptionRepository,
    @inject(SteamSubscriptionRepository)
    private readonly steam: SteamSubscriptionRepository,
  ) {}

  list(): Promise<Record<string, string>> {
    return this.channels.list();
  }

  async get(name: string): Promise<Record<string, string>> {
    let alias = requireChannelAlias(name);
    let channelId = await this.channels.get(alias);

    if (!channelId) throw new HttpException(404, `No channel alias for ${alias}`);

    return { [this.channels.key(alias)]: channelId };
  }

  async set(name: string, channelId: string): Promise<Record<string, string>> {
    let alias = requireChannelAlias(name);
    let trimmedId = channelId.trim();

    if (!/^\d+$/.test(trimmedId))
      throw new HttpException(400, "channelId must be a numeric Discord channel or thread id");

    await this.channels.save(alias, trimmedId);
    return { [this.channels.key(alias)]: trimmedId };
  }

  async delete(name: string): Promise<{ deleted: string }> {
    let alias = requireChannelAlias(name);
    let key = this.channels.key(alias);
    let existing = await this.channels.get(alias);

    if (!existing) throw new HttpException(404, `No channel alias for ${alias}`);

    let inUse = await this.findSubscriptionsUsingChannel(key);

    if (inUse.length > 0)
      throw new HttpException(409, `Channel alias "${key}" is in use by: ${inUse.join(", ")}`);

    await this.channels.delete(alias);
    return { deleted: key };
  }

  async validateTarget(channel?: string): Promise<string | undefined> {
    if (!channel) return undefined;

    if (!channel.startsWith(CHANNEL_PREFIX)) return channel;

    let alias = requireChannelAlias(channel.slice(CHANNEL_PREFIX.length));
    let target = await this.channels.get(alias);

    if (!target)
      throw new HttpException(
        400,
        `Unknown channel alias "${channel}". Create it via PUT /admin/channels/${alias}.`,
      );

    return channel;
  }

  private async findSubscriptionsUsingChannel(key: string): Promise<string[]> {
    let [kick, youtube, steam] = await Promise.all([
      this.kick.list(),
      this.youtube.list(),
      this.steam.list(),
    ]);
    let matches: string[] = [];

    for (let sub of kick) if (sub.channel === key) matches.push(this.kick.key(sub.id));

    for (let sub of youtube) if (sub.channel === key) matches.push(this.youtube.key(sub.id));

    for (let sub of steam) if (sub.channel === key) matches.push(this.steam.key(sub.id));

    return matches;
  }
}

function requireChannelAlias(value: string): string {
  if (!isValidChannelAlias(value))
    throw new HttpException(
      400,
      "Channel alias must start with a letter or digit and contain only lowercase letters, numbers, '-' or '_'",
    );

  return value;
}
