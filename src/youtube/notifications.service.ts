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

export type YouTubeNotificationKind = "upload" | "upcoming" | "live";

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
    let source = clearPolling ? "websub" : "poll";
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
    // sent (tracked in KV). Tracked upcoming streams bypass the 24h
    // published check so go-live pings still work when scheduled >24h ahead.
    let publishedAt = new Date(video.published).getTime();
    let isRecent: boolean = Date.now() - publishedAt < ONE_DAY_IN_MS;
    let hasAlreadySent = false;
    let hasSentUpcoming = false;

    if (isSubscribed) {
      hasAlreadySent = await this.subscriptions.hasSentVideo(video.videoId);

      if (!hasAlreadySent)
        hasSentUpcoming = await this.subscriptions.hasSentUpcomingVideo(video.videoId);
    }

    if (!isSubscribed || !sub || hasAlreadySent || (!isRecent && !hasSentUpcoming)) {
      this.logger.info("Video skipped", {
        videoId: video.videoId,
        channelId: video.channelId,
        published: video.published,
        updated: video.updated,
        isSubscribed,
        isRecent,
        hasAlreadySent,
        hasSentUpcoming,
        membersOnly: video.membersOnly === true,
        source,
      });
      return;
    }

    let enriched = await this.enrichVideoDetails(video);

    if (!enriched) {
      this.logger.info("Video skipped: not found in YouTube API", {
        videoId: video.videoId,
        channelId: video.channelId,
        source,
      });
      return;
    }

    switch (enriched.liveBroadcastContent) {
      // Scheduled livestream or premiere: post one heads-up and leave
      // `youtube_video_sent:` free so a go-live ping can still post later.
      case "upcoming": {
        if (hasSentUpcoming) {
          this.logger.info("Upcoming video skipped: heads-up already sent", {
            videoId: enriched.videoId,
            channelId: enriched.channelId,
            scheduledStartTime: enriched.scheduledStartTime,
            source,
          });
          return;
        }

        await this.subscriptions.markUpcomingVideoSent(
          enriched.videoId,
          enriched.scheduledStartTime,
        );

        this.logger.info("Upcoming video accepted, sending heads-up", {
          videoId: enriched.videoId,
          channelId: enriched.channelId,
          scheduledStartTime: enriched.scheduledStartTime,
          membersOnly: enriched.membersOnly === true,
          source,
        });
        this.dispatchUpload(ctx, enriched, sub, "upcoming");
        return;
      }

      // Active livestream or premiere: post the go-live notification and mark
      // the video sent so duplicate pings do not re-post.
      case "live": {
        await this.subscriptions.markVideoSent(
          enriched.videoId,
          enriched.actualStartTime ?? enriched.published,
        );
        this.logger.info("Live video accepted, sending go-live notification", {
          videoId: enriched.videoId,
          channelId: enriched.channelId,
          actualStartTime: enriched.actualStartTime,
          hadUpcomingHeadsUp: hasSentUpcoming,
          membersOnly: enriched.membersOnly === true,
          source,
        });
        this.dispatchUpload(ctx, enriched, sub, "live");
        return;
      }

      // Normal upload (`"none"` or unavailable). If an upcoming heads-up was
      // already sent, the stream ended or was cancelled before we saw it live.
      default: {
        if (!isRecent || hasSentUpcoming) {
          if (hasSentUpcoming && enriched.liveBroadcastContent === "none")
            await this.subscriptions.markVideoSent(
              enriched.videoId,
              enriched.actualEndTime ?? enriched.published,
            );

          this.logger.info("Video skipped", {
            videoId: enriched.videoId,
            channelId: enriched.channelId,
            isRecent,
            hasSentUpcoming,
            liveBroadcastContent: enriched.liveBroadcastContent,
            source,
          });
          return;
        }

        this.logger.info("Video accepted, sending notification", {
          videoId: enriched.videoId,
          channelId: enriched.channelId,
          published: enriched.published,
          updated: enriched.updated,
          membersOnly: enriched.membersOnly === true,
          source,
        });

        // ponytail: KV is eventually consistent, so pings landing in
        // different colos within ~60s could double-send; a Durable
        // Object would make this exactly-once if that ever matters.
        await this.subscriptions.markVideoSent(enriched.videoId, enriched.published);
        this.dispatchUpload(ctx, enriched, sub, "upload");
      }
    }
  }

  async processYouTubeUpload(
    video: YouTubeVideo,
    sub: YouTubeSubscription,
    kind: YouTubeNotificationKind = notificationKindForVideo(video),
  ) {
    let { videoId, title, channelName, channelId, videoUrl, membersOnly, scheduledStartTime } =
      video;
    let thumbnailUrl = `https://i3.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
    let description =
      kind === "upcoming" ? formatScheduledStartDescription(scheduledStartTime) : undefined;

    let message = {
      content: formatYouTubeContent(kind, membersOnly === true),
      embeds: [
        {
          title,
          url: videoUrl,
          ...(description ? { description } : {}),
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
      kind,
      content: message,
    });

    let sent = await this.discord.sendMessage("youtube", message, sub.channel);

    if (sent)
      this.logger.info("YouTube Discord message sent", { videoId, channelId, kind, discord: sent });

    return sent;
  }

  private async enrichVideoDetails(video: YouTubeVideo): Promise<YouTubeVideo | null> {
    try {
      let details = await this.api.fetchVideo(video.videoId);

      if (!details) return null;

      return video.membersOnly ? { ...details, membersOnly: true } : details;
    } catch (error) {
      this.logger.warn("YouTube video details lookup failed, falling back to feed metadata", {
        videoId: video.videoId,
        error: error instanceof Error ? error.message : String(error),
      });
      return video;
    }
  }

  private dispatchUpload(
    ctx: Pick<ExecutionContext, "waitUntil">,
    video: YouTubeVideo,
    sub: YouTubeSubscription,
    kind: YouTubeNotificationKind,
  ): void {
    ctx.waitUntil(
      this.processYouTubeUpload(video, sub, kind).catch((error) => {
        this.logger.error("YouTube upload processing failed", {
          videoId: video.videoId,
          kind,
          error: error instanceof Error ? error.message : String(error),
        });
      }),
    );
  }
}

function notificationKindForVideo(video: YouTubeVideo): YouTubeNotificationKind {
  if (video.liveBroadcastContent === "upcoming") return "upcoming";

  if (video.liveBroadcastContent === "live") return "live";

  return "upload";
}

function formatYouTubeContent(kind: YouTubeNotificationKind, membersOnly: boolean): string {
  if (kind === "upcoming")
    return membersOnly
      ? ":star: Upcoming members-only YouTube live stream!"
      : ":calendar: Upcoming YouTube live stream!";

  if (kind === "live")
    return membersOnly
      ? ":star: Members-only YouTube live stream is live now!"
      : ":red_circle: YouTube live stream is live now!";

  return membersOnly
    ? ":star: Members-only YouTube video just uploaded!"
    : ":new: YouTube video just uploaded!";
}

function formatScheduledStartDescription(scheduledStartTime?: string): string | undefined {
  if (!scheduledStartTime) return undefined;

  let ms = Date.parse(scheduledStartTime);

  if (!Number.isFinite(ms)) return undefined;

  let unix = Math.floor(ms / 1_000);

  return `Starts <t:${unix}:F> (<t:${unix}:R>)`;
}
