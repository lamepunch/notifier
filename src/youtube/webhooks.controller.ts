import { Controller, Get, Post, type RouterContext } from "stratal/router";
import { inject } from "stratal/di";
import { z, type infer as Infer } from "zod/mini";

import { WebSubService } from "@/youtube/websub.service";

const webSubVerification = z
  .object({
    "hub.mode": z.enum(["subscribe", "unsubscribe"]),
    "hub.topic": z.url(),
    "hub.challenge": z.string().check(z.minLength(1)),
    "hub.lease_seconds": z.optional(z.string().check(z.regex(/^\d+$/))),
  })
  .check(
    z.refine(
      (query) => query["hub.mode"] !== "subscribe" || query["hub.lease_seconds"] !== undefined,
      "hub.lease_seconds is required when subscribing",
    ),
  );

@Controller("/webhooks/youtube")
export class YouTubeWebhooksController {
  constructor(
    @inject(WebSubService)
    private readonly webSub: WebSubService,
  ) {}

  @Get("/", { query: webSubVerification })
  async verify(ctx: RouterContext): Promise<Response> {
    let {
      "hub.mode": mode,
      "hub.topic": topic,
      "hub.challenge": challenge,
    } = ctx.query<Infer<typeof webSubVerification>>();

    return ctx.text(await this.webSub.verify({ mode, topic, challenge }));
  }

  @Post("/")
  async notify(ctx: RouterContext): Promise<Response> {
    let { c } = ctx;

    await this.webSub.notify(await c.req.text(), c.executionCtx);
    return c.body(null, 200);
  }
}
