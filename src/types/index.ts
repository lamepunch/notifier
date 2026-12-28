export type Provider = "kick" | "youtube" | "steam" | "bungie";

export const POLL_MESSAGE_TYPES = ["bungie.poll", "steam.poll", "youtube.poll"] as const;

export type PollMessageType = (typeof POLL_MESSAGE_TYPES)[number];

export interface PollJob<TId extends string | number = string | number> {
  id: TId;
}
