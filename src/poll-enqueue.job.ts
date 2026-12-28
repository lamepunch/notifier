import type { CronJob, ScheduledController } from "stratal/cron";
import type { LoggerService } from "stratal/logger";
import type { IQueueSender } from "stratal/queue";

import type { PollJob, PollMessageType } from "@/types";

/**
 * Shared cron base for jobs that fan out provider poll messages onto the `poll` queue.
 * Keep `schedule` in sync with `wrangler.jsonc`.
 */
export abstract class PollEnqueueJob<TId extends string | number> implements CronJob {
  static schedule = "30 0-4,13-23 * * *";

  protected abstract readonly messageType: PollMessageType;

  constructor(
    protected readonly polls: IQueueSender,
    protected readonly logger: LoggerService,
  ) {}

  async execute(_controller: ScheduledController): Promise<void> {
    await this.enqueuePolls("cron");
  }

  protected abstract listTargetIds(): Promise<TId[]>;
  protected abstract logQueued(id: TId, source: string): void;

  poll(id: TId, source = "admin"): Promise<void> {
    this.logQueued(id, source);
    return this.polls.dispatch<PollJob<TId>>({
      type: this.messageType,
      payload: { id },
      metadata: { idempotencyKey: crypto.randomUUID() },
    });
  }

  async enqueuePolls(source = "cron"): Promise<{ count: number }> {
    let ids = await this.listTargetIds();

    for (let id of ids) await this.poll(id, source);

    return { count: ids.length };
  }
}
