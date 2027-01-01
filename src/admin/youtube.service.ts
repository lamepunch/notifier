import { Transient, inject } from "stratal/di";
import { HttpException } from "stratal/errors";

import { AdminChannelsService } from "@/admin/channels.service";
import { YOUTUBE_CHANNEL_ID_RE, YouTubeApiService } from "@/youtube/api.service";
import { YouTubePollEnqueueJob } from "@/youtube/jobs/poll-enqueue.job";
import { YouTubeNotificationService } from "@/youtube/notifications.service";
import { YouTubeSubscriptionRepository } from "@/youtube/subscription.repository";
import { WebSubService } from "@/youtube/websub.service";

const YOUTUBE_VIDEO_ID_RE = /^[\w-]{11}$/;

@Transient()
export class AdminYouTubeService {
  constructor(
    @inject(YouTubeSubscriptionRepository)
    private readonly youtube: YouTubeSubscriptionRepository,
    @inject(YouTubeApiService)
    private readonly youtubeApi: YouTubeApiService,
    @inject(YouTubeNotificationService)
    private readonly notifications: YouTubeNotificationService,
    @inject(YouTubePollEnqueueJob)
    private readonly pollJob: YouTubePollEnqueueJob,
    @inject(WebSubService)
    private readonly webSub: WebSubService,
    @inject(AdminChannelsService)
    private readonly channels: AdminChannelsService,
  ) {}

  async list(): Promise<Record<string, unknown>> {
    return Object.fromEntries(
      (await this.youtube.list()).map((record) => [this.youtube.key(record.id), record]),
    );
  }

  /** One YouTube subscription from KV plus its live WebSub hub state. */
  async get(id: string) {
    requireYouTubeId(id);

    let record = await this.youtube.get(id);

    if (!record) throw new HttpException(404, `No YouTube subscription for ${id}`);

    return { [this.youtube.key(id)]: record, hub: await this.webSub.hubDetails(record) };
  }

  async add(alias: string, validatedChannel?: string) {
    let found = await this.youtubeApi.lookupChannel(alias);
    let record = await this.youtube.upsert(found, validatedChannel);

    await this.webSub.enqueue(record.id);
    return {
      [this.youtube.key(record.id)]: record,
      message: "YouTube WebSub job enqueued",
      channelId: found.id,
    };
  }

  async setActive(id: string, active: boolean) {
    requireYouTubeId(id);
    let record = await this.youtube.setActive(id, active);

    if (!record) throw new HttpException(404, `No YouTube subscription for ${id}`);

    return { [this.youtube.key(id)]: record };
  }

  async resync() {
    return {
      message: "YouTube WebSub jobs enqueued",
      ...(await this.webSub.resync(true)),
    };
  }

  hubStatus() {
    return this.webSub.hubStatus();
  }

  async setPolling(id: string, enabled: boolean) {
    requireYouTubeId(id);
    let record = await this.youtube.setPolling(id, enabled);

    if (!record) throw new HttpException(404, `No YouTube subscription for ${id}`);

    if (record.polling === true) await this.pollJob.poll(id);

    return { [this.youtube.key(id)]: record };
  }

  async setPollingMembers(id: string, enabled: boolean) {
    requireYouTubeId(id);
    let record = await this.youtube.setPollingMembers(id, enabled);

    if (!record) throw new HttpException(404, `No YouTube subscription for ${id}`);

    if (record.pollingMembers === true) await this.pollJob.poll(id);

    return { [this.youtube.key(id)]: record };
  }

  /**
   * Post a video to Discord regardless of active/recent/dedup checks.
   * The embed and default channel come from the uploader's subscription.
   */
  async postVideo(videoId: string, channel?: string, membersOnly?: boolean) {
    if (!YOUTUBE_VIDEO_ID_RE.test(videoId))
      throw new HttpException(400, "videoId must be a YouTube video id");

    let video = await this.youtubeApi.fetchVideo(videoId);

    if (!video) throw new HttpException(404, `No YouTube video ${videoId}`);

    let sub = await this.youtube.get(video.channelId);

    if (!sub) throw new HttpException(404, `No YouTube subscription for ${video.channelId}`);

    let validatedChannel = await this.channels.validateTarget(channel);
    let discord = await this.notifications.processYouTubeUpload(
      membersOnly ? { ...video, membersOnly: true } : video,
      validatedChannel ? { ...sub, channel: validatedChannel } : sub,
    );

    if (!discord) throw new HttpException(502, "Discord rejected the message; check Workers Logs");

    // Stops a later hub ping or poll from posting it again.
    if (video.liveBroadcastContent === "upcoming")
      await this.youtube.markUpcomingVideoSent(video.videoId, video.scheduledStartTime);
    else await this.youtube.markVideoSent(video.videoId, video.published);

    return { videoId, channelId: video.channelId, discord };
  }
}

function requireYouTubeId(id: string) {
  if (!YOUTUBE_CHANNEL_ID_RE.test(id))
    throw new HttpException(400, "id must be a YouTube channel id");
}
