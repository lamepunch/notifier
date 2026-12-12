import { DI_TOKENS, Singleton, inject } from "stratal/di";
import type { StratalEnv } from "stratal";

import { CHANNEL_PREFIX } from "@/kv";

const CHANNEL_ALIAS_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function isValidChannelAlias(value: string): boolean {
  return CHANNEL_ALIAS_RE.test(value);
}

/**
 * KV access for named Discord channel aliases (`channel:{name}` -> Discord channel or thread id).
 */
@Singleton()
export class ChannelAliasRepository {
  constructor(@inject(DI_TOKENS.CloudflareEnv) private readonly env: StratalEnv) {}

  /** Public because admin routes and subscription records store the full prefixed key (`channel:{name}`). */
  key(name: string): string {
    return `${CHANNEL_PREFIX}${name}`;
  }

  get(name: string): Promise<string | null> {
    return this.env.subs.get(this.key(name));
  }

  save(name: string, channelId: string): Promise<void> {
    return this.env.subs.put(this.key(name), channelId);
  }

  delete(name: string): Promise<void> {
    return this.env.subs.delete(this.key(name));
  }

  async list(): Promise<Record<string, string>> {
    let page = await this.env.subs.list({ prefix: CHANNEL_PREFIX, limit: 100 });

    if (page.keys.length === 0) return {};

    let values = await this.env.subs.get(page.keys.map((entry) => entry.name));
    let out: Record<string, string> = {};

    for (let [key, value] of values.entries()) if (value !== null) out[key] = value;

    return out;
  }

  /**
   * Resolve a channel reference to a Discord channel/thread id.
   * Values starting with `channel:` are looked up in KV; everything else is treated as a literal Discord id.
   */
  resolve(channel: string): Promise<string | null> {
    if (!channel.startsWith(CHANNEL_PREFIX)) return Promise.resolve(channel);

    return this.env.subs.get(channel);
  }
}
