import { DI_TOKENS, inject, Transient } from "stratal/di";
import type { StratalEnv } from "stratal";
import type { YouTubeChannelListResponse, YouTubeTarget } from "@/types/youtube";
import type { KickChannelResponse, LookupResult, Provider, Subscription } from "@/types";
import { HttpException } from "stratal/errors";
import type { YouTubeSubscription as YouTubeRecord } from "@/types/youtube";
import { CHANNEL_PREFIX } from "@/kv";
import { ChannelAliasRepository, isValidChannelAlias } from "@/discord/channel-alias.repository";
import { SteamPollEnqueueJob } from "@/steam/jobs/poll-enqueue.job";
import { SteamPollingService } from "@/steam/polling.service";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";
import { SubscriptionsService } from "@/subscriptions";
import { YouTubePollEnqueueJob } from "@/youtube/jobs/poll-enqueue.job";
import { YouTubeNotificationService } from "@/youtube/notifications.service";
import { YouTubePollingService } from "@/youtube/polling.service";
import { YouTubeSubscriptionRepository } from "@/youtube/subscription.repository";
import { WebSubService } from "@/youtube/websub.service";

const PROVIDERS: Provider[] = ["kick", "youtube", "steam"];
const YOUTUBE_ID_RE = /^UC[\w-]{22}$/;
const YOUTUBE_VIDEO_ID_RE = /^[\w-]{11}$/;

@Transient()
export class AdminService {
  constructor(
    @inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv,
    @inject(WebSubService)
    private readonly webSub: WebSubService,
    @inject(YouTubePollEnqueueJob)
    private readonly pollJob: YouTubePollEnqueueJob,
    @inject(SubscriptionsService)
    private readonly subscriptions: SubscriptionsService,
    @inject(YouTubeSubscriptionRepository)
    private readonly youtube: YouTubeSubscriptionRepository,
    @inject(YouTubePollingService)
    private readonly youtubeApi: YouTubePollingService,
    @inject(YouTubeNotificationService)
    private readonly notifications: YouTubeNotificationService,
    @inject(SteamSubscriptionRepository)
    private readonly steam: SteamSubscriptionRepository,
    @inject(SteamPollingService)
    private readonly steamApi: SteamPollingService,
    @inject(SteamPollEnqueueJob)
    private readonly steamPollJob: SteamPollEnqueueJob,
    @inject(ChannelAliasRepository)
    private readonly channels: ChannelAliasRepository,
  ) {}

  listChannels(): Promise<Record<string, string>> {
    return this.channels.list();
  }

  async getChannel(name: string): Promise<Record<string, string>> {
    let alias = requireChannelAlias(name);
    let channelId = await this.channels.get(alias);

    if (!channelId) throw new HttpException(404, `No channel alias for ${alias}`);

    return { [this.channels.key(alias)]: channelId };
  }

  async setChannel(name: string, channelId: string): Promise<Record<string, string>> {
    let alias = requireChannelAlias(name);
    let trimmedId = channelId.trim();

    if (!/^\d+$/.test(trimmedId))
      throw new HttpException(400, "channelId must be a numeric Discord channel or thread id");

    await this.channels.save(alias, trimmedId);
    return { [this.channels.key(alias)]: trimmedId };
  }

  async deleteChannel(name: string): Promise<{ deleted: string }> {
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

  async list(provider?: string): Promise<Record<string, Record<string, unknown>>> {
    let names = provider ? [requireProvider(provider)] : PROVIDERS;
    let out: Record<string, Record<string, unknown>> = {};

    for (let name of names)
      if (name === "kick")
        out[name] = Object.fromEntries(
          (await this.subscriptions.list<Subscription>("kick")).map((record) => [
            this.subscriptions.key("kick", record.id),
            record,
          ]),
        );
      else if (name === "youtube")
        out[name] = Object.fromEntries(
          (await this.youtube.list()).map((record) => [this.youtube.key(record.id), record]),
        );
      else
        out[name] = Object.fromEntries(
          (await this.steam.list()).map((record) => [this.steam.key(record.id), record]),
        );

    return out;
  }

  async resyncYouTube() {
    return {
      message: "YouTube WebSub jobs enqueued",
      ...(await this.webSub.resync(true)),
    };
  }

  youtubeHubStatus() {
    return this.webSub.hubStatus();
  }

  /** One YouTube subscription from KV plus its live WebSub hub state. */
  async getYouTube(id: string) {
    requireYouTubeId(id);

    let record = await this.youtube.get(id);

    if (!record) throw new HttpException(404, `No YouTube subscription for ${id}`);

    return { [this.youtube.key(id)]: record, hub: await this.webSub.hubDetails(record) };
  }

  /** One Steam subscription from KV by numeric app id. */
  async getSteam(id: string) {
    let appId = requireSteamAppId(id);
    let record = await this.steam.get(appId);

    if (!record) throw new HttpException(404, `No Steam subscription for ${id}`);

    return { [this.steam.key(appId)]: record };
  }

  async pollSteam(id: string) {
    let appId = requireSteamAppId(id);
    let record = await this.steam.get(appId);

    if (!record) throw new HttpException(404, `No Steam subscription for ${id}`);

    if (!record.active) throw new HttpException(400, `Steam subscription for ${id} is inactive`);

    await this.steamPollJob.poll(appId);
    return { [this.steam.key(appId)]: record, message: "Steam poll job enqueued" };
  }

  async setSteamSummarize(id: string, enabled: boolean) {
    let appId = requireSteamAppId(id);
    let record = await this.steam.setSummarize(appId, enabled);

    if (!record) throw new HttpException(404, `No Steam subscription for ${id}`);

    return { [this.steam.key(appId)]: record };
  }

  /**
   * Post a video to Discord regardless of active/recent/dedup checks.
   * The embed and default channel come from the uploader's subscription.
   */
  async postYouTubeVideo(videoId: string, channel?: string, membersOnly?: boolean) {
    if (!YOUTUBE_VIDEO_ID_RE.test(videoId))
      throw new HttpException(400, "videoId must be a YouTube video id");

    let video = await this.youtubeApi.fetchVideo(videoId);

    if (!video) throw new HttpException(404, `No YouTube video ${videoId}`);

    let sub = await this.youtube.get(video.channelId);

    if (!sub) throw new HttpException(404, `No YouTube subscription for ${video.channelId}`);

    let validatedChannel = await this.validateChannelTarget(channel);
    let discord = await this.notifications.processYouTubeUpload(
      membersOnly ? { ...video, membersOnly: true } : video,
      validatedChannel ? { ...sub, channel: validatedChannel } : sub,
    );

    if (!discord) throw new HttpException(502, "Discord rejected the message; check Workers Logs");

    // Stops a later hub ping or poll from posting it again.
    await this.youtube.markVideoSent(video.videoId, video.published);
    return { videoId, channelId: video.channelId, discord };
  }

  async add(provider: string, alias: string, channel?: string, summarize?: boolean) {
    let resolved = requireProvider(provider);
    let validatedChannel = await this.validateChannelTarget(channel);

    if (resolved === "steam") {
      let found = await this.steamApi.lookupApp(alias);
      let record = await this.steam.upsert(found, validatedChannel, summarize);

      return { [this.steam.key(record.id)]: record };
    }

    let found = await lookupByAlias(resolved, alias, this.env.YOUTUBE_TOKEN);

    if (found.provider === "youtube") {
      let record = await this.youtube.upsert(found.record, validatedChannel);

      await this.webSub.enqueue(record.id);
      return {
        [this.youtube.key(record.id)]: record,
        message: "YouTube WebSub job enqueued",
        channelId: found.record.id,
      };
    }

    return upsertKick(found.record, validatedChannel, this.subscriptions);
  }

  async setActive(provider: string, id: string, active: boolean) {
    let resolved = requireProvider(provider);

    if (resolved === "kick") {
      let userId = Number(id);

      if (!Number.isInteger(userId)) throw new HttpException(400, "id must be a Kick user id");

      let existing = await this.subscriptions.get<Subscription>("kick", userId);

      if (!existing) throw new HttpException(404, `No Kick subscription for ${id}`);

      let record: Subscription = { ...existing, active };

      await this.subscriptions.save("kick", record);
      return { [this.subscriptions.key("kick", userId)]: record };
    }

    if (resolved === "steam") {
      let appId = requireSteamAppId(id);
      let record = await this.steam.setActive(appId, active);

      if (!record) throw new HttpException(404, `No Steam subscription for ${id}`);

      return { [this.steam.key(appId)]: record };
    }

    requireYouTubeId(id);
    let record = await this.youtube.setActive(id, active);

    if (!record) throw new HttpException(404, `No YouTube subscription for ${id}`);

    return { [this.youtube.key(id)]: record };
  }

  async setYouTubePolling(id: string, enabled: boolean) {
    requireYouTubeId(id);
    let record = await this.youtube.setPolling(id, enabled);

    if (!record) throw new HttpException(404, `No YouTube subscription for ${id}`);

    if (record.polling === true) await this.pollJob.poll(id);

    return { [this.youtube.key(id)]: record };
  }

  async setYouTubePollingMembers(id: string, enabled: boolean) {
    requireYouTubeId(id);
    let record = await this.youtube.setPollingMembers(id, enabled);

    if (!record) throw new HttpException(404, `No YouTube subscription for ${id}`);

    if (record.pollingMembers === true) await this.pollJob.poll(id);

    return { [this.youtube.key(id)]: record };
  }

  private async validateChannelTarget(channel?: string): Promise<string | undefined> {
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
      this.subscriptions.list<Subscription>("kick"),
      this.youtube.list(),
      this.steam.list(),
    ]);
    let matches: string[] = [];

    for (let sub of kick)
      if (sub.channel === key) matches.push(this.subscriptions.key("kick", sub.id));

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

function requireProvider(value: string): Provider {
  if (!PROVIDERS.includes(value as Provider))
    throw new HttpException(400, `provider must be one of: ${PROVIDERS.join(", ")}`);

  return value as Provider;
}

function requireYouTubeId(id: string) {
  if (!YOUTUBE_ID_RE.test(id)) throw new HttpException(400, "id must be a YouTube channel id");
}

function requireSteamAppId(id: string): number {
  let appId = Number(id);

  if (!/^\d+$/.test(id) || !Number.isSafeInteger(appId) || appId <= 0)
    throw new HttpException(400, "id must be a Steam app id");

  return appId;
}

async function lookupByAlias(
  provider: "kick" | "youtube",
  alias: string,
  youtubeToken?: string,
): Promise<LookupResult> {
  if (provider === "kick") return { provider, record: await lookupKick(alias) };

  return { provider, record: await lookupYouTube(alias, youtubeToken) };
}

async function upsertKick(
  found: Subscription,
  channel: string | undefined,
  subscriptions: SubscriptionsService,
): Promise<Record<string, Subscription>> {
  let existing = await subscriptions.get<Subscription>("kick", found.id);
  let record: Subscription = { id: found.id, slug: found.slug, active: true };

  record.channel = channel || found.channel || existing?.channel;
  record.links = found.links || existing?.links;
  record.mentions = found.mentions || existing?.mentions;

  if (!record.channel) delete record.channel;

  if (!record.links) delete record.links;

  if (!record.mentions) delete record.mentions;

  await subscriptions.save("kick", record);
  return { [subscriptions.key("kick", record.id)]: record };
}

async function upstreamError(url: string, response: Response): Promise<never> {
  let body = await response.text();

  throw new HttpException(502, `${url} failed: ${response.status} ${body.slice(0, 200)}`);
}

async function lookupKick(alias: string): Promise<Subscription> {
  let url = `https://kick.com/api/v2/channels/${encodeURIComponent(alias)}`;
  let response = await fetch(url, { headers: { Accept: "application/json" } });

  if (!response.ok) await upstreamError(url, response);

  let data = (await response.json()) as KickChannelResponse;

  if (typeof data.user_id !== "number")
    throw new HttpException(502, `Kick channel ${alias} has no user_id`);

  return { id: data.user_id, slug: data.slug || alias, active: true };
}

function parseYouTubeAlias(alias: string): YouTubeTarget {
  let value = alias.trim();

  if (YOUTUBE_ID_RE.test(value)) return { id: value };

  value = value.replace(/^https?:\/\//i, "").replace(/^(www\.|m\.)?youtube\.com\//i, "");
  let channel = value.match(/^channel\/(UC[\w-]{22})/);

  if (channel) return { id: channel[1] };

  value = value.replace(/^@/, "").replace(/[/?#].*$/, "");

  if (YOUTUBE_ID_RE.test(value)) return { id: value };

  if (!value) throw new HttpException(400, `Invalid YouTube alias: ${alias}`);

  return { handle: value };
}

async function lookupYouTube(alias: string, youtubeToken?: string): Promise<YouTubeRecord> {
  if (!youtubeToken) throw new HttpException(500, "YOUTUBE_TOKEN is not set");

  let target = parseYouTubeAlias(alias);
  let params = new URLSearchParams({ part: "snippet", key: youtubeToken });

  if (target.id) params.set("id", target.id);
  else if (target.handle) params.set("forHandle", target.handle);

  let url = `https://www.googleapis.com/youtube/v3/channels?${params}`;
  let response = await fetch(url, { headers: { Accept: "application/json" } });

  if (!response.ok) await upstreamError("https://www.googleapis.com/youtube/v3/channels", response);

  let item = ((await response.json()) as YouTubeChannelListResponse).items?.[0];

  if (!item?.id || !item.snippet) throw new HttpException(404, `No YouTube channel for ${alias}`);

  let customUrl = item.snippet.customUrl;
  let channelUrl = `https://www.youtube.com/channel/${item.id}`;

  if (customUrl)
    channelUrl = customUrl.startsWith("http")
      ? customUrl
      : `https://www.youtube.com/${customUrl.replace(/^\//, "")}`;

  let record: YouTubeRecord = {
    id: item.id,
    name: item.snippet.title || target.handle || item.id,
    url: channelUrl,
    active: true,
  };
  let icon =
    item.snippet.thumbnails?.high?.url ||
    item.snippet.thumbnails?.medium?.url ||
    item.snippet.thumbnails?.default?.url;

  if (icon) record.icon = icon;

  return record;
}
