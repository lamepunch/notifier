import { DI_TOKENS, Singleton, inject } from "stratal/di";
import type { StratalEnv } from "stratal";

import { YOUTUBE_PREFIX, youtubeVideoSentKey } from "@/kv";
import { SubscriptionRepository } from "@/subscription.repository";
import type { YouTubeSubscription } from "@/types/youtube";

const VIDEO_SENT_TTL_IN_S = 7 * 24 * 60 * 60;

/**
 * KV access for YouTube subscriptions (`youtube:{channelId}`) and the
 * per-video dedup markers (`youtube_video_sent:{videoId}`).
 */
@Singleton()
export class YouTubeSubscriptionRepository extends SubscriptionRepository<
  string,
  YouTubeSubscription
> {
  protected readonly prefix = YOUTUBE_PREFIX;

  constructor(@inject(DI_TOKENS.CloudflareEnv) env: StratalEnv) {
    super(env);
  }

  /**
   * Returns the updated record, or null when the channel is unknown.
   * Disabling deletes the field: `polling` is stored as `true` or absent, never `false`.
   * Read-modify-write, not atomic.
   */
  setPolling(channelId: string, enabled: boolean): Promise<YouTubeSubscription | null> {
    return this.setFlag(channelId, "polling", enabled);
  }

  /**
   * Returns the updated record, or null when the channel is unknown.
   * Disabling deletes the field: `pollingMembers` is stored as `true` or absent, never `false`.
   * Read-modify-write, not atomic.
   */
  setPollingMembers(channelId: string, enabled: boolean): Promise<YouTubeSubscription | null> {
    return this.setFlag(channelId, "pollingMembers", enabled);
  }

  /**
   * Store a freshly looked-up channel as active, keeping the Discord channel,
   * WebSub timestamps, and polling flag from any existing record. Always sets
   * `active: true`, so re-adding a deactivated channel reactivates it. An explicit
   * `channel` overrides the existing one.
   */
  async upsert(found: YouTubeSubscription, channel?: string): Promise<YouTubeSubscription> {
    let existing = await this.get(found.id);
    let record: YouTubeSubscription = {
      id: found.id,
      name: found.name,
      url: found.url,
      active: true,
    };

    if (found.icon) record.icon = found.icon;

    record.channel = channel || existing?.channel;

    if (!record.channel) delete record.channel;

    if (existing?.lastSubscribedAt) record.lastSubscribedAt = existing.lastSubscribedAt;

    if (existing?.lastVerifiedAt) record.lastVerifiedAt = existing.lastVerifiedAt;

    if (existing?.polling === true) record.polling = true;

    if (existing?.pollingMembers === true) record.pollingMembers = true;

    await this.save(record);
    return record;
  }

  /** True while a dedup marker exists; markers expire after VIDEO_SENT_TTL_IN_S. */
  hasSentVideo(videoId: string): Promise<boolean> {
    return this.env.subs.get(youtubeVideoSentKey(videoId)).then((value) => value !== null);
  }

  /**
   * The TTL is the dedup window: a video re-announced after it expires would be
   * sent again. Only the key's existence is checked; `published` is kept for debugging.
   */
  markVideoSent(videoId: string, published: string): Promise<void> {
    return this.env.subs.put(youtubeVideoSentKey(videoId), published, {
      expirationTtl: VIDEO_SENT_TTL_IN_S,
    });
  }

  private setFlag(
    channelId: string,
    field: "polling" | "pollingMembers",
    enabled: boolean,
  ): Promise<YouTubeSubscription | null> {
    return this.update(channelId, (existing) => {
      let record: YouTubeSubscription = { ...existing };

      if (enabled) record[field] = true;
      else delete record[field];

      return record;
    });
  }
}
