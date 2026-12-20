import { z, type infer as Infer } from "zod/mini";
import { inject } from "stratal/di";
import { Controller, Get, Post, type RouterContext } from "stratal/router";

import { AdminYouTubeService } from "@/admin/youtube.service";

const nonEmptyTrimmedString = () => z.string().check(z.trim(), z.minLength(1));

const postVideoBody = z.object({
  channel: z.optional(nonEmptyTrimmedString()),
  membersOnly: z.optional(z.boolean()),
});

const pollSubscriptionBody = z.object({
  polling: z.boolean(),
});

const pollMembersSubscriptionBody = z.object({
  pollingMembers: z.boolean(),
});

@Controller("/admin", { security: ["bearerAuth"] })
export class AdminYouTubeController {
  constructor(@inject(AdminYouTubeService) private readonly service: AdminYouTubeService) {}

  @Get("/subscriptions/youtube/hub", {
    summary: "Check YouTube hub status",
    description: "Read WebSub hub state and lease expiry for all active YouTube channels.",
  })
  async hubStatus(ctx: RouterContext) {
    return ctx.json(await this.service.hubStatus());
  }

  // Registered after /youtube/hub so "hub" isn't captured as :id.
  @Get("/subscriptions/youtube/:id", {
    params: z.object({ id: z.string() }),
    summary: "Get YouTube subscription",
    description:
      "Read one stored YouTube subscription by channel id, with its live WebSub hub state.",
  })
  async getYouTube(ctx: RouterContext) {
    return ctx.json(await this.service.get(ctx.param("id")));
  }

  @Post("/subscriptions/youtube/resync", {
    summary: "Resync YouTube subscriptions",
    description: "Enqueue WebSub subscription jobs for all active YouTube channels.",
  })
  async resync(ctx: RouterContext) {
    return ctx.json(await this.service.resync());
  }

  @Post("/subscriptions/youtube/:id/poll", {
    params: z.object({ id: z.string() }),
    body: pollSubscriptionBody,
    summary: "Set YouTube polling",
    description: "Enable or disable polling fallback for a YouTube channel.",
  })
  async setPolling(ctx: RouterContext) {
    let { polling } = await ctx.body<Infer<typeof pollSubscriptionBody>>();

    return ctx.json(await this.service.setPolling(ctx.param("id"), polling));
  }

  @Post("/subscriptions/youtube/:id/poll-members", {
    params: z.object({ id: z.string() }),
    body: pollMembersSubscriptionBody,
    summary: "Set YouTube members-only polling",
    description: "Enable or disable members-only (`UUMF`) polling for a YouTube channel.",
  })
  async setPollingMembers(ctx: RouterContext) {
    let { pollingMembers } = await ctx.body<Infer<typeof pollMembersSubscriptionBody>>();

    return ctx.json(await this.service.setPollingMembers(ctx.param("id"), pollingMembers));
  }

  @Post("/youtube/videos/:videoId/post", {
    params: z.object({ videoId: z.string() }),
    body: postVideoBody,
    summary: "Post YouTube video",
    description:
      "Post a video to Discord, skipping dedup and recency checks. Uses the uploader's subscription channel unless `channel` (a Discord channel/thread id or `channel:{name}` alias) is given.",
  })
  async postVideo(ctx: RouterContext) {
    let { videoId } = ctx.param();
    let { channel, membersOnly } = await ctx.body<Infer<typeof postVideoBody>>();

    return ctx.json(await this.service.postVideo(videoId, channel, membersOnly));
  }
}
