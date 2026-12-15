import { z, type infer as Infer } from "zod/mini";
import { inject } from "stratal/di";
import { Controller, Delete, Get, Post, Put, type RouterContext } from "stratal/router";
import { AdminService } from "@/admin/admin.service";

const nonEmptyTrimmedString = () => z.string().check(z.trim(), z.minLength(1));

const addSubscriptionBody = z.object({
  alias: nonEmptyTrimmedString(),
  channel: z.optional(nonEmptyTrimmedString()),
  summarize: z.optional(z.boolean()),
});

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

const summarizeSubscriptionBody = z.object({
  summarize: z.boolean(),
});

const setChannelBody = z.object({
  channelId: nonEmptyTrimmedString(),
});

@Controller("/admin", { security: ["bearerAuth"] })
export class AdminController {
  constructor(@inject(AdminService) private readonly service: AdminService) {}

  @Get("/channels", {
    summary: "List channel aliases",
    description: "List all named Discord channel aliases.",
  })
  async listChannels(ctx: RouterContext) {
    return ctx.json(await this.service.listChannels());
  }

  @Get("/channels/:name", {
    params: z.object({ name: z.string() }),
    summary: "Get channel alias",
    description: "Read one named Discord channel alias.",
  })
  async getChannel(ctx: RouterContext) {
    return ctx.json(await this.service.getChannel(ctx.param("name")));
  }

  @Put("/channels/:name", {
    params: z.object({ name: z.string() }),
    body: setChannelBody,
    summary: "Set channel alias",
    description:
      "Create or update a named Discord channel alias pointing to a Discord channel or thread id.",
  })
  async setChannel(ctx: RouterContext) {
    let body = await ctx.body<Infer<typeof setChannelBody>>();

    return ctx.json(await this.service.setChannel(ctx.param("name"), body.channelId));
  }

  @Delete("/channels/:name", {
    params: z.object({ name: z.string() }),
    summary: "Delete channel alias",
    description: "Delete a named Discord channel alias when no stored subscription references it.",
  })
  async deleteChannel(ctx: RouterContext) {
    return ctx.json(await this.service.deleteChannel(ctx.param("name")));
  }

  @Get("/subscriptions", {
    summary: "List subscriptions",
    description: "List all stored Kick, YouTube, and Steam subscriptions.",
  })
  async list(ctx: RouterContext) {
    return ctx.json(await this.service.list());
  }

  @Get("/subscriptions/:provider", {
    params: z.object({ provider: z.string() }),
    summary: "List provider subscriptions",
    description: "List stored subscriptions for a provider.",
  })
  async listProvider(ctx: RouterContext) {
    return ctx.json(await this.service.list(ctx.param("provider")));
  }

  @Get("/subscriptions/youtube/hub", {
    summary: "Check YouTube hub status",
    description: "Read WebSub hub state and lease expiry for all active YouTube channels.",
  })
  async hubStatus(ctx: RouterContext) {
    return ctx.json(await this.service.youtubeHubStatus());
  }

  // Registered after /youtube/hub so "hub" isn't captured as :id.
  @Get("/subscriptions/youtube/:id", {
    params: z.object({ id: z.string() }),
    summary: "Get YouTube subscription",
    description:
      "Read one stored YouTube subscription by channel id, with its live WebSub hub state.",
  })
  async getYouTube(ctx: RouterContext) {
    return ctx.json(await this.service.getYouTube(ctx.param("id")));
  }

  @Get("/subscriptions/steam/:id", {
    params: z.object({ id: z.string() }),
    summary: "Get Steam subscription",
    description: "Read one stored Steam subscription by numeric app id.",
  })
  async getSteam(ctx: RouterContext) {
    return ctx.json(await this.service.getSteam(ctx.param("id")));
  }

  @Post("/subscriptions/youtube/resync", {
    summary: "Resync YouTube subscriptions",
    description: "Enqueue WebSub subscription jobs for all active YouTube channels.",
  })
  async resync(ctx: RouterContext) {
    return ctx.json(await this.service.resyncYouTube());
  }

  @Post("/subscriptions/youtube/:id/poll", {
    params: z.object({ id: z.string() }),
    body: pollSubscriptionBody,
    summary: "Set YouTube polling",
    description: "Enable or disable polling fallback for a YouTube channel.",
  })
  async setPolling(ctx: RouterContext) {
    let body = await ctx.body<Infer<typeof pollSubscriptionBody>>();

    return ctx.json(await this.service.setYouTubePolling(ctx.param("id"), body.polling));
  }

  @Post("/subscriptions/youtube/:id/poll-members", {
    params: z.object({ id: z.string() }),
    body: pollMembersSubscriptionBody,
    summary: "Set YouTube members-only polling",
    description: "Enable or disable members-only (`UUMF`) polling for a YouTube channel.",
  })
  async setPollingMembers(ctx: RouterContext) {
    let body = await ctx.body<Infer<typeof pollMembersSubscriptionBody>>();

    return ctx.json(
      await this.service.setYouTubePollingMembers(ctx.param("id"), body.pollingMembers),
    );
  }

  @Post("/subscriptions/steam/:id/poll", {
    params: z.object({ id: z.string() }),
    summary: "Poll Steam subscription",
    description: "Enqueue a Steam News poll job for an active Steam app subscription.",
  })
  async pollSteam(ctx: RouterContext) {
    return ctx.json(await this.service.pollSteam(ctx.param("id")));
  }

  @Post("/subscriptions/steam/:id/summarize", {
    params: z.object({ id: z.string() }),
    body: summarizeSubscriptionBody,
    summary: "Set Steam AI summarization",
    description: "Enable or disable Cloudflare Workers AI summaries for a Steam app subscription.",
  })
  async setSteamSummarize(ctx: RouterContext) {
    let body = await ctx.body<Infer<typeof summarizeSubscriptionBody>>();

    return ctx.json(await this.service.setSteamSummarize(ctx.param("id"), body.summarize));
  }

  @Post("/youtube/videos/:videoId/post", {
    params: z.object({ videoId: z.string() }),
    body: postVideoBody,
    summary: "Post YouTube video",
    description:
      "Post a video to Discord, skipping dedup and recency checks. Uses the uploader's subscription channel unless `channel` (a Discord channel/thread id or `channel:{name}` alias) is given.",
  })
  async postVideo(ctx: RouterContext) {
    let body = await ctx.body<Infer<typeof postVideoBody>>();

    return ctx.json(
      await this.service.postYouTubeVideo(ctx.param("videoId"), body.channel, body.membersOnly),
    );
  }

  @Post("/subscriptions/:provider", {
    params: z.object({ provider: z.string() }),
    body: addSubscriptionBody,
    summary: "Add subscription",
    description:
      "Look up a provider alias and store a new active subscription. `channel` accepts a Discord channel/thread id or a `channel:{name}` alias from `/admin/channels` (required when adding a new `steam` subscription); `summarize` defaults to `true` for `steam` (pass `false` to disable Workers AI summaries).",
  })
  async add(ctx: RouterContext) {
    let body = await ctx.body<Infer<typeof addSubscriptionBody>>();

    return ctx.json(
      await this.service.add(ctx.param("provider"), body.alias, body.channel, body.summarize),
    );
  }

  @Post("/subscriptions/:provider/:id/status/:state", {
    params: z.object({
      provider: z.string(),
      id: z.string(),
      state: z.enum(["activate", "deactivate"]),
    }),
    summary: "Set subscription status",
    description: "Mark a stored subscription as active or inactive.",
  })
  async setStatus(ctx: RouterContext) {
    return ctx.json(
      await this.service.setActive(
        ctx.param("provider"),
        ctx.param("id"),
        ctx.param("state") === "activate",
      ),
    );
  }
}
