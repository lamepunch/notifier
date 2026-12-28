import { Transient, inject } from "stratal/di";
import { HttpException } from "stratal/errors";

import { BungieApiService } from "@/bungie/api.service";
import { BungiePollEnqueueJob } from "@/bungie/jobs/poll-enqueue.job";
import { BungieSubscriptionRepository } from "@/bungie/subscription.repository";

@Transient()
export class AdminBungieService {
  constructor(
    @inject(BungieSubscriptionRepository)
    private readonly bungie: BungieSubscriptionRepository,
    @inject(BungieApiService)
    private readonly bungieApi: BungieApiService,
    @inject(BungiePollEnqueueJob)
    private readonly bungiePollJob: BungiePollEnqueueJob,
  ) {}

  async list(): Promise<Record<string, unknown>> {
    return Object.fromEntries(
      (await this.bungie.list()).map((record) => [this.bungie.key(record.id), record]),
    );
  }

  /** One Bungie subscription from KV by feed id (e.g. `news`). */
  async get(id: string) {
    let feedId = this.bungieApi.parseFeedId(id);
    let record = await this.bungie.get(feedId);

    if (!record) throw new HttpException(404, `No Bungie subscription for ${id}`);

    return { [this.bungie.key(feedId)]: record };
  }

  async add(alias: string, validatedChannel?: string, summarize?: boolean) {
    let found = this.bungieApi.buildMetadata(alias);
    let record = await this.bungie.upsert(found, validatedChannel, summarize);

    return { [this.bungie.key(record.id)]: record };
  }

  async setActive(id: string, active: boolean) {
    let feedId = this.bungieApi.parseFeedId(id);
    let record = await this.bungie.setActive(feedId, active);

    if (!record) throw new HttpException(404, `No Bungie subscription for ${id}`);

    return { [this.bungie.key(feedId)]: record };
  }

  async poll(id: string) {
    let feedId = this.bungieApi.parseFeedId(id);
    let record = await this.bungie.get(feedId);

    if (!record) throw new HttpException(404, `No Bungie subscription for ${id}`);

    if (!record.active) throw new HttpException(400, `Bungie subscription for ${id} is inactive`);

    await this.bungiePollJob.poll(feedId);
    return { [this.bungie.key(feedId)]: record, message: "Bungie poll job enqueued" };
  }

  async setSummarize(id: string, enabled: boolean) {
    let feedId = this.bungieApi.parseFeedId(id);
    let record = await this.bungie.setSummarize(feedId, enabled);

    if (!record) throw new HttpException(404, `No Bungie subscription for ${id}`);

    return { [this.bungie.key(feedId)]: record };
  }
}
