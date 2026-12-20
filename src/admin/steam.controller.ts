import { z, type infer as Infer } from "zod/mini";
import { inject } from "stratal/di";
import { Controller, Get, Post, type RouterContext } from "stratal/router";

import { AdminSteamService } from "@/admin/steam.service";

const summarizeSubscriptionBody = z.object({
  summarize: z.boolean(),
});

@Controller("/admin/subscriptions/steam", { security: ["bearerAuth"] })
export class AdminSteamController {
  constructor(@inject(AdminSteamService) private readonly service: AdminSteamService) {}

  @Get("/:id", {
    params: z.object({ id: z.string() }),
    summary: "Get Steam subscription",
    description: "Read one stored Steam subscription by numeric app id.",
  })
  async getSteam(ctx: RouterContext) {
    return ctx.json(await this.service.get(ctx.param("id")));
  }

  @Post("/:id/poll", {
    params: z.object({ id: z.string() }),
    summary: "Poll Steam subscription",
    description: "Enqueue a Steam News poll job for an active Steam app subscription.",
  })
  async pollSteam(ctx: RouterContext) {
    return ctx.json(await this.service.poll(ctx.param("id")));
  }

  @Post("/:id/summarize", {
    params: z.object({ id: z.string() }),
    body: summarizeSubscriptionBody,
    summary: "Set Steam AI summarization",
    description: "Enable or disable Cloudflare Workers AI summaries for a Steam app subscription.",
  })
  async setSteamSummarize(ctx: RouterContext) {
    let { summarize } = await ctx.body<Infer<typeof summarizeSubscriptionBody>>();

    return ctx.json(await this.service.setSummarize(ctx.param("id"), summarize));
  }
}
