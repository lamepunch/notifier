import { z, type infer as Infer } from "zod/mini";
import { inject } from "stratal/di";
import { Controller, Delete, Get, Put, type RouterContext } from "stratal/router";

import { AdminChannelsService } from "@/admin/channels.service";

const nonEmptyTrimmedString = () => z.string().check(z.trim(), z.minLength(1));

const setChannelBody = z.object({
  channelId: nonEmptyTrimmedString(),
});

@Controller("/admin/channels", { security: ["bearerAuth"] })
export class AdminChannelsController {
  constructor(@inject(AdminChannelsService) private readonly service: AdminChannelsService) {}

  @Get("/", {
    summary: "List channel aliases",
    description: "List all named Discord channel aliases.",
  })
  async listChannels(ctx: RouterContext) {
    return ctx.json(await this.service.list());
  }

  @Get("/:name", {
    params: z.object({ name: z.string() }),
    summary: "Get channel alias",
    description: "Read one named Discord channel alias.",
  })
  async getChannel(ctx: RouterContext) {
    return ctx.json(await this.service.get(ctx.param("name")));
  }

  @Put("/:name", {
    params: z.object({ name: z.string() }),
    body: setChannelBody,
    summary: "Set channel alias",
    description:
      "Create or update a named Discord channel alias pointing to a Discord channel or thread id.",
  })
  async setChannel(ctx: RouterContext) {
    let { channelId } = await ctx.body<Infer<typeof setChannelBody>>();

    return ctx.json(await this.service.set(ctx.param("name"), channelId));
  }

  @Delete("/:name", {
    params: z.object({ name: z.string() }),
    summary: "Delete channel alias",
    description: "Delete a named Discord channel alias when no stored subscription references it.",
  })
  async deleteChannel(ctx: RouterContext) {
    return ctx.json(await this.service.delete(ctx.param("name")));
  }
}
