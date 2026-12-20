import { inject } from "stratal/di";
import { Controller, Post, type RouterContext } from "stratal/router";

import { KickNotificationService } from "@/kick/notifications.service";
import type { LivestreamStatusUpdated } from "@/types/kick";

@Controller("/webhooks/kick")
export class KickWebhooksController {
  constructor(
    @inject(KickNotificationService)
    private readonly notifications: KickNotificationService,
  ) {}

  @Post("/")
  async notify(ctx: RouterContext): Promise<Response> {
    let { c } = ctx;

    // @TODO: verify webhook signature
    if (ctx.header("Kick-Event-Type") === "livestream.status.updated") {
      let data = await c.req.json<LivestreamStatusUpdated>();

      if (data.is_live) c.executionCtx.waitUntil(this.notifications.notifyLive(data));
    }

    return c.body(null, 200);
  }
}
