import { z, type infer as Infer } from "zod/mini";
import { inject } from "stratal/di";
import { Controller, Get, Post, type RouterContext } from "stratal/router";

import { AdminBungieService } from "@/admin/bungie.service";

const summarizeSubscriptionBody = z.object({
  summarize: z.boolean(),
});

@Controller("/admin/subscriptions/bungie", { security: ["bearerAuth"] })
export class AdminBungieController {
  constructor(@inject(AdminBungieService) private readonly service: AdminBungieService) {}

  @Get("/:id", {
    params: z.object({ id: z.string() }),
    summary: "Get Bungie subscription",
    description: "Read one stored Bungie.net feed subscription by feed id.",
  })
  async getBungie(ctx: RouterContext) {
    return ctx.json(await this.service.get(ctx.param("id")));
  }

  @Post("/:id/poll", {
    params: z.object({ id: z.string() }),
    summary: "Poll Bungie subscription",
    description: "Enqueue a Bungie.net news poll job for an active feed subscription.",
  })
  async pollBungie(ctx: RouterContext) {
    return ctx.json(await this.service.poll(ctx.param("id")));
  }

  @Post("/:id/summarize", {
    params: z.object({ id: z.string() }),
    body: summarizeSubscriptionBody,
    summary: "Set Bungie AI summarization",
    description: "Enable or disable Cloudflare Workers AI summaries for a Bungie.net subscription.",
  })
  async setBungieSummarize(ctx: RouterContext) {
    let { summarize } = await ctx.body<Infer<typeof summarizeSubscriptionBody>>();

    return ctx.json(await this.service.setSummarize(ctx.param("id"), summarize));
  }
}
