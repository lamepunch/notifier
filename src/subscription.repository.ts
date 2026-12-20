import type { StratalEnv } from "stratal";

/**
 * Shared KV repository base for provider subscription records (`{prefix}{id}`).
 * Subclasses apply `@Singleton()` and inject `DI_TOKENS.CloudflareEnv`.
 */
export abstract class SubscriptionRepository<
  TId extends string | number,
  TRecord extends { id: TId; active: boolean },
> {
  protected abstract readonly prefix: string;

  constructor(protected readonly env: StratalEnv) {}

  /** Public because admin routes key their responses by it; nothing else builds these keys by hand. */
  key(id: TId): string {
    return `${this.prefix}${id}`;
  }

  get(id: TId): Promise<TRecord | null> {
    return this.env.subs.get<TRecord>(this.key(id), { type: "json" });
  }

  save(record: TRecord): Promise<void> {
    return this.env.subs.put(this.key(record.id), JSON.stringify(record));
  }

  async list(): Promise<TRecord[]> {
    // Subscription counts are intentionally small; one page keeps this repository simple.
    let page = await this.env.subs.list({ prefix: this.prefix, limit: 100 });

    if (page.keys.length === 0) return [];

    let values = await this.env.subs.get<TRecord>(
      page.keys.map((entry) => entry.name),
      { type: "json" },
    );

    return [...values.values()].filter((value): value is TRecord => value !== null);
  }

  async listActive(): Promise<TRecord[]> {
    return (await this.list()).filter((sub) => sub.active);
  }

  /**
   * Returns the updated record, or null when the subscription is unknown.
   * Read-modify-write, not atomic: concurrent writers can lose updates.
   */
  setActive(id: TId, active: boolean): Promise<TRecord | null> {
    return this.update(id, (existing) => ({ ...existing, active }));
  }

  /**
   * Returns the updated record, or null when the subscription is unknown.
   * Read-modify-write, not atomic: concurrent writers can lose updates.
   */
  protected async update(id: TId, mutate: (existing: TRecord) => TRecord): Promise<TRecord | null> {
    let existing = await this.get(id);

    if (!existing) return null;

    let record = mutate(existing);

    await this.save(record);
    return record;
  }
}
