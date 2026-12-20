import { Transient, inject } from "stratal/di";
import { HttpException } from "stratal/errors";

import { SteamApiService } from "@/steam/api.service";
import { SteamPollEnqueueJob } from "@/steam/jobs/poll-enqueue.job";
import { SteamSubscriptionRepository } from "@/steam/subscription.repository";

@Transient()
export class AdminSteamService {
  constructor(
    @inject(SteamSubscriptionRepository)
    private readonly steam: SteamSubscriptionRepository,
    @inject(SteamApiService)
    private readonly steamApi: SteamApiService,
    @inject(SteamPollEnqueueJob)
    private readonly steamPollJob: SteamPollEnqueueJob,
  ) {}

  async list(): Promise<Record<string, unknown>> {
    return Object.fromEntries(
      (await this.steam.list()).map((record) => [this.steam.key(record.id), record]),
    );
  }

  /** One Steam subscription from KV by numeric app id. */
  async get(id: string) {
    let appId = requireSteamAppId(id);
    let record = await this.steam.get(appId);

    if (!record) throw new HttpException(404, `No Steam subscription for ${id}`);

    return { [this.steam.key(appId)]: record };
  }

  async add(alias: string, validatedChannel?: string, summarize?: boolean) {
    let found = await this.steamApi.lookupApp(alias);
    let record = await this.steam.upsert(found, validatedChannel, summarize);

    return { [this.steam.key(record.id)]: record };
  }

  async setActive(id: string, active: boolean) {
    let appId = requireSteamAppId(id);
    let record = await this.steam.setActive(appId, active);

    if (!record) throw new HttpException(404, `No Steam subscription for ${id}`);

    return { [this.steam.key(appId)]: record };
  }

  async poll(id: string) {
    let appId = requireSteamAppId(id);
    let record = await this.steam.get(appId);

    if (!record) throw new HttpException(404, `No Steam subscription for ${id}`);

    if (!record.active) throw new HttpException(400, `Steam subscription for ${id} is inactive`);

    await this.steamPollJob.poll(appId);
    return { [this.steam.key(appId)]: record, message: "Steam poll job enqueued" };
  }

  async setSummarize(id: string, enabled: boolean) {
    let appId = requireSteamAppId(id);
    let record = await this.steam.setSummarize(appId, enabled);

    if (!record) throw new HttpException(404, `No Steam subscription for ${id}`);

    return { [this.steam.key(appId)]: record };
  }
}

function requireSteamAppId(id: string): number {
  let appId = Number(id);

  if (!/^\d+$/.test(id) || !Number.isSafeInteger(appId) || appId <= 0)
    throw new HttpException(400, "id must be a Steam app id");

  return appId;
}
