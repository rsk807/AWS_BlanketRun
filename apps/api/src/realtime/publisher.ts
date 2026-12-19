import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { Hash } from "@smithy/hash-node";
import { SignatureV4 } from "@smithy/signature-v4";

import type { VillageEvent } from "./events";

/** AppSync Events accepts at most 5 events per publish request. */
export const MAX_EVENTS_PER_REQUEST = 5;

export type PublishFn = (channel: string, events: VillageEvent[]) => Promise<void>;

export class PublishError extends Error {
  override name = "PublishError";
}

/**
 * Publishes to AppSync Events over HTTPS, signed with the function's IAM role
 * (SigV4, service "appsync"). Only AWS can publish: browsers can subscribe but
 * the namespace's publish mode is IAM.
 */
export function appSyncPublisher(
  httpHost: string,
  region: string,
  fetchImpl: typeof fetch = fetch,
  signer = new SignatureV4({
    credentials: defaultProvider(),
    region,
    service: "appsync",
    sha256: Hash.bind(null, "sha256"),
  }),
): PublishFn {
  return async (channel, events) => {
    for (let i = 0; i < events.length; i += MAX_EVENTS_PER_REQUEST) {
      const body = JSON.stringify({
        channel,
        events: events.slice(i, i + MAX_EVENTS_PER_REQUEST).map((e) => JSON.stringify(e)),
      });
      const signed = await signer.sign({
        method: "POST",
        protocol: "https:",
        hostname: httpHost,
        path: "/event",
        headers: { host: httpHost, "content-type": "application/json" },
        body,
      });
      const res = await fetchImpl(`https://${httpHost}/event`, {
        method: "POST",
        headers: signed.headers,
        body,
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new PublishError(`AppSync Events returned ${res.status}`);
      // A 200 can still report per-event failures.
      const reply = (await res.json().catch(() => ({}))) as { failed?: unknown[] };
      if (Array.isArray(reply.failed) && reply.failed.length > 0) {
        throw new PublishError(`AppSync Events rejected ${reply.failed.length} event(s)`);
      }
    }
  };
}
