import { Transient, inject } from "stratal/di";
import { LOGGER_TOKENS } from "stratal/logger";
import type { LoggerService } from "stratal/logger";

import { DiscordService } from "@/discord/discord.service";
import type { YouTubeSubscription, YouTubeVideo } from "@/types/youtube";
import { YouTubeApiService } from "@/youtube/api.service";
import { YouTubeSubscriptionRepository } from "@/youtube/subscription.repository";

const YOUTUBE_EMBED_COLOR = 16_711_680;
const YOUTUBE_MEMBERS_EMBED_COLOR = 2_860_608;
const ONE_DAY_IN_MS = 24 * 60 * 60 * 1_000;

@Transient()
export class YouTubeNotificationService {
  constructor(
    @inject(YouTubeApiService) private readonly api: YouTubeApiService,
    @inject(DiscordService) private readonly discord: DiscordService,
    @inject(YouTubeSubscriptionRepository)
    private readonly subscriptions: YouTubeSubscriptionRepository,
    @inject(LOGGER_TOKENS.LoggerService) private readonly logger: LoggerService,
  ) {}

  async poll(channelId: string, ctx: Pick<ExecutionContext, "waitUntil">): Promise<void> {
    let sub = await this.subscriptions.get(channelId);

    if (!sub?.active || (sub.polling !== true && sub.pollingMembers !== true)) return;

    if (sub.polling === true)
      for (let video of await this.api.fetchUploadsPlaylistVideos(channelId))
        await this.notifyIfNewYouTubeVideo(video, ctx);

    if (sub.pollingMembers === true)
      for (let video of await this.api.fetchMembersOnlyPlaylistVideos(channelId))
        await this.notifyIfNewYouTubeVideo(video, ctx);
  }

  async notifyIfNewYouTubeVideo(
    video: YouTubeVideo,
    ctx: Pick<ExecutionContext, "waitUntil">,
    { clearPolling = false }: { clearPolling?: boolean } = {},
  ): Promise<void> {
    let sub = await this.subscriptions.get(video.channelId);

    let isSubscribed: boolean = !!sub?.active;

    // Clear polling on any hub notification for an active subscription.
    if (clearPolling && isSubscribed && sub?.polling === true) {
      await this.subscriptions.setPolling(video.channelId, false);
      this.logger.info("Cleared YouTube polling after hub notification", {
        channelId: video.channelId,
        videoId: video.videoId,
      });
    }

    // Pings also fire for edits of old videos and are retried by the
    // hub, so "new upload" means: published recently AND not already
    // sent (tracked in KV).
    let publishedAt = new Date(video.published).getTime();
    let isRecent: boolean = Date.now() - publishedAt < ONE_DAY_IN_MS;
    let hasAlreadySent = false;

    if (isSubscribed && isRecent)
      hasAlreadySent = await this.subscriptions.hasSentVideo(video.videoId);

    let isAccepted: boolean = isSubscribed && isRecent && !hasAlreadySent;

    this.logger.info(isAccepted ? "Video accepted, sending notification" : "Video skipped", {
      videoId: video.videoId,
      channelId: video.channelId,
      published: video.published,
      updated: video.updated,
      isSubscribed,
      isRecent,
      hasAlreadySent,
      membersOnly: video.membersOnly === true,
    });

    if (!isAccepted || !sub) return;

    // ponytail: KV is eventually consistent, so pings landing in
    // different colos within ~60s could double-send; a Durable
    // Object would make this exactly-once if that ever matters.
    await this.subscriptions.markVideoSent(video.videoId, video.published);
    try {
      ctx.waitUntil(this.processYouTubeUpload(video, sub));
    } catch (error) {
      this.logger.error("YouTube upload processing failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async processYouTubeUpload(video: YouTubeVideo, sub: YouTubeSubscription) {
    let { videoId, title, channelName, channelId, videoUrl, membersOnly } = video;
    let thumbnailUrl = `https://i3.ytimg.com/vi/${videoId}/maxresdefault.jpg`;

    let message = {
      content: membersOnly
        ? ":star: Members-only YouTube video just uploaded!"
        : ":new: YouTube video just uploaded!",
      embeds: [
        {
          title,
          url: videoUrl,
          image: { url: thumbnailUrl },
          author: {
            name: sub.name || channelName,
            url: sub.url || `https://www.youtube.com/channel/${channelId}`,
            ...(sub.icon ? { icon_url: sub.icon } : {}),
          },
          color: membersOnly ? YOUTUBE_MEMBERS_EMBED_COLOR : YOUTUBE_EMBED_COLOR,
        },
      ],
    };

    this.logger.info("YouTube Discord message constructed", {
      content: message,
    });

    let sent = await this.discord.sendMessage("youtube", message, sub.channel);

    if (sent)
      this.logger.info("YouTube Discord message sent", { videoId, channelId, discord: sent });

    return sent;
  }
}
