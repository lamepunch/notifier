import { Transient, inject } from "stratal/di";
import { HttpException } from "stratal/errors";

import { AdminBungieService } from "@/admin/bungie.service";
import { AdminChannelsService } from "@/admin/channels.service";
import { AdminSteamService } from "@/admin/steam.service";
import { AdminYouTubeService } from "@/admin/youtube.service";
import { KickApiService } from "@/kick/api.service";
import { KickSubscriptionRepository } from "@/kick/subscription.repository";
import type { Provider } from "@/types";

const PROVIDERS: Provider[] = ["kick", "youtube", "steam", "bungie"];

@Transient()
export class AdminSubscriptionsService {
  constructor(
    @inject(AdminChannelsService)
    private readonly channels: AdminChannelsService,
    @inject(AdminYouTubeService)
    private readonly youtube: AdminYouTubeService,
    @inject(AdminSteamService)
    private readonly steam: AdminSteamService,
    @inject(AdminBungieService)
    private readonly bungie: AdminBungieService,
    @inject(KickSubscriptionRepository)
    private readonly kick: KickSubscriptionRepository,
    @inject(KickApiService)
    private readonly kickApi: KickApiService,
  ) {}

  async list(provider?: string): Promise<Record<string, Record<string, unknown>>> {
    let names = provider ? [requireProvider(provider)] : PROVIDERS;
    let out: Record<string, Record<string, unknown>> = {};

    for (let name of names)
      if (name === "kick")
        out[name] = Object.fromEntries(
          (await this.kick.list()).map((record) => [this.kick.key(record.id), record]),
        );
      else if (name === "youtube") out[name] = await this.youtube.list();
      else if (name === "steam") out[name] = await this.steam.list();
      else out[name] = await this.bungie.list();

    return out;
  }

  async add(provider: string, alias: string, channel?: string, summarize?: boolean) {
    let resolved = requireProvider(provider);
    let validatedChannel = await this.channels.validateTarget(channel);

    if (resolved === "steam") return this.steam.add(alias, validatedChannel, summarize);

    if (resolved === "bungie") return this.bungie.add(alias, validatedChannel, summarize);

    if (resolved === "youtube") return this.youtube.add(alias, validatedChannel);

    let found = await this.kickApi.lookupChannel(alias);
    let record = await this.kick.upsert(found, validatedChannel);

    return { [this.kick.key(record.id)]: record };
  }

  async setActive(provider: string, id: string, active: boolean) {
    let resolved = requireProvider(provider);

    if (resolved === "kick") {
      let userId = Number(id);

      if (!Number.isInteger(userId)) throw new HttpException(400, "id must be a Kick user id");

      let record = await this.kick.setActive(userId, active);

      if (!record) throw new HttpException(404, `No Kick subscription for ${id}`);

      return { [this.kick.key(userId)]: record };
    }

    if (resolved === "steam") return this.steam.setActive(id, active);

    if (resolved === "bungie") return this.bungie.setActive(id, active);

    return this.youtube.setActive(id, active);
  }
}

function requireProvider(value: string): Provider {
  if (!PROVIDERS.includes(value as Provider))
    throw new HttpException(400, `provider must be one of: ${PROVIDERS.join(", ")}`);

  return value as Provider;
}
