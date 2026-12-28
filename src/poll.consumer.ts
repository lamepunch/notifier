import type { StratalExecutionContext } from "stratal";
import { DI_TOKENS, Transient, inject } from "stratal/di";
import type { IQueueConsumer, QueueMessage } from "stratal/queue";

import { BungieNotificationService } from "@/bungie/notifications.service";
import { SteamNotificationService } from "@/steam/notifications.service";
import { POLL_MESSAGE_TYPES, type PollJob, type PollMessageType } from "@/types";
import { YouTubeNotificationService } from "@/youtube/notifications.service";

type PollHandler = (payload: PollJob) => Promise<void>;

@Transient()
export class PollConsumer implements IQueueConsumer<PollJob> {
  readonly messageTypes: string[] = [...POLL_MESSAGE_TYPES];

  private readonly handlers: Readonly<Record<PollMessageType, PollHandler>>;

  constructor(
    @inject(DI_TOKENS.ExecutionContext) ctx: StratalExecutionContext,
    @inject(BungieNotificationService) bungie: BungieNotificationService,
    @inject(SteamNotificationService) steam: SteamNotificationService,
    @inject(YouTubeNotificationService) youtube: YouTubeNotificationService,
  ) {
    this.handlers = {
      "bungie.poll": ({ id }) => bungie.poll(String(id)),
      "steam.poll": ({ id }) => steam.poll(Number(id)),
      "youtube.poll": ({ id }) => youtube.poll(String(id), ctx),
    };
  }

  async handle(message: QueueMessage<PollJob>): Promise<void> {
    if (!isPollMessageType(message.type))
      throw new Error(`Unknown poll message type: ${message.type}`);

    await this.handlers[message.type](message.payload);
  }
}

function isPollMessageType(type: string): type is PollMessageType {
  return (POLL_MESSAGE_TYPES as readonly string[]).includes(type);
}
