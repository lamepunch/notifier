import { Transient } from "stratal/di";
import { HttpException } from "stratal/errors";

import type { KickChannelResponse, KickSubscription } from "@/types/kick";

@Transient()
export class KickApiService {
  async lookupChannel(alias: string): Promise<KickSubscription> {
    let url = `https://kick.com/api/v2/channels/${encodeURIComponent(alias)}`;
    let response = await fetch(url, { headers: { Accept: "application/json" } });

    if (!response.ok) {
      let body = await response.text();

      throw new HttpException(502, `${url} failed: ${response.status} ${body.slice(0, 200)}`);
    }

    let data = (await response.json()) as KickChannelResponse;

    if (typeof data.user_id !== "number")
      throw new HttpException(502, `Kick channel ${alias} has no user_id`);

    return { id: data.user_id, slug: data.slug || alias, active: true };
  }
}
