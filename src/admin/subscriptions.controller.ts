import { z, type infer as Infer } from "zod/mini";
import { inject } from "stratal/di";
import { Controller, Get, Post, type RouterContext } from "stratal/router";

import { AdminSubscriptionsService } from "@/admin/subscriptions.service";

const nonEmptyTrimmedString = () => z.string().check(z.trim(), z.minLength(1));

const addSubscriptionBody = z.object({
  alias: nonEmptyTrimmedString(),
  channel: z.optional(nonEmptyTrimmedString()),
  summarize: z.optional(z.boolean()),
});

@Controller("/admin/subscriptions", { security: ["bearerAuth"] })
export class AdminSubscriptionsController {
  constructor(
    @inject(AdminSubscriptionsService) private readonly service: AdminSubscriptionsService,
  ) {}

  @Get("/", {
    summary: "List subscriptions",
    description: "List all stored Kick, YouTube, Steam, and Bungie subscriptions.",
  })
  async list(ctx: RouterContext) {
    return ctx.json(await this.service.list());
  }

  @Get("/:provider", {
    params: z.object({ provider: z.string() }),
    summary: "List provider subscriptions",
    description: "List stored subscriptions for a provider.",
  })
  async listProvider(ctx: RouterContext) {
    return ctx.json(await this.service.list(ctx.param("provider")));
  }

  @Post("/:provider", {
    params: z.object({ provider: z.string() }),
    body: addSubscriptionBody,
    summary: "Add subscription",
    description:
      "Look up a provider alias and store a new active subscription. `channel` accepts a Discord channel/thread id or a `channel:{name}` alias from `/admin/channels` (required when adding a new `steam` or `bungie` subscription); `summarize` defaults to `true` for `steam` and `bungie` (pass `false` to disable Workers AI summaries).",
  })
  async add(ctx: RouterContext) {
    let { provider } = ctx.param();
    let { alias, channel, summarize } = await ctx.body<Infer<typeof addSubscriptionBody>>();

    return ctx.json(await this.service.add(provider, alias, channel, summarize));
  }

  @Post("/:provider/:id/status/:state", {
    params: z.object({
      provider: z.string(),
      id: z.string(),
      state: z.enum(["activate", "deactivate"]),
    }),
    summary: "Set subscription status",
    description: "Mark a stored subscription as active or inactive.",
  })
  async setStatus(ctx: RouterContext) {
    let { provider, id, state } = ctx.param();

    return ctx.json(await this.service.setActive(provider, id, state === "activate"));
  }
}
