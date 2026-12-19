import { describe, expect, test } from "bun:test";

import { base64Url, connectRealtime, type RealtimeState } from "./realtime";

class FakeSocket extends EventTarget {
  sent: Record<string, unknown>[] = [];
  closed = false;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    super();
  }
  send(text: string) {
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.dispatchEvent(new Event("close"));
  }
  server(msg: Record<string, unknown>) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(msg) }));
  }
}

const config = {
  httpHost: "h.appsync-api.example",
  realtimeHost: "r.appsync-realtime-api.example",
  channel: "/village/*",
};
const tick = () => new Promise((r) => setTimeout(r, 0));

function harness() {
  const sockets: FakeSocket[] = [];
  const events: string[] = [];
  const states: RealtimeState[] = [];
  const stop = connectRealtime({
    config,
    token: async () => "tok",
    onEvent: (t) => events.push(t),
    onState: (s) => states.push(s),
    socket: (url, protocols) => {
      const s = new FakeSocket(url, protocols);
      sockets.push(s);
      return s as unknown as WebSocket;
    },
  });
  return { sockets, events, states, stop };
}

describe("AppSync Events client", () => {
  test("connects with the token in the header subprotocol, then subscribes to the village channel", async () => {
    const h = harness();
    await tick();
    const ws = h.sockets[0]!;
    expect(ws.url).toBe("wss://r.appsync-realtime-api.example/event/realtime");
    expect(ws.protocols[0]).toBe("aws-appsync-event-ws");
    expect(ws.protocols[1]).toBe(
      `header-${base64Url(JSON.stringify({ host: config.httpHost, Authorization: "tok" }))}`,
    );
    expect(ws.protocols[1]).not.toMatch(/[+/=]/);

    ws.dispatchEvent(new Event("open"));
    expect(ws.sent[0]).toEqual({ type: "connection_init" });
    ws.server({ type: "connection_ack", connectionTimeoutMs: 300000 });
    const sub = ws.sent[1]!;
    expect(sub).toMatchObject({
      type: "subscribe",
      channel: "/village/*",
      authorization: { host: config.httpHost, Authorization: "tok" },
    });
    ws.server({ type: "subscribe_success", id: sub.id });
    expect(h.states.at(-1)).toBe("live");

    ws.server({ type: "data", id: sub.id, event: JSON.stringify({ type: "inventory.updated", id: "harbor" }) });
    ws.server({ type: "data", id: "someone-else", event: "{}" });
    expect(h.events).toEqual(["inventory.updated"]);
    h.stop();
  });

  test("a refused subscription closes the socket and goes offline (polling carries on)", async () => {
    const h = harness();
    await tick();
    const ws = h.sockets[0]!;
    ws.dispatchEvent(new Event("open"));
    ws.server({ type: "connection_ack" });
    ws.server({ type: "subscribe_error", id: ws.sent[1]!.id });
    expect(ws.closed).toBe(true);
    expect(h.states.at(-1)).toBe("offline");
    h.stop();
  });

  test("stopping closes the socket and never reconnects", async () => {
    const h = harness();
    await tick();
    h.stop();
    expect(h.sockets[0]!.closed).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(h.sockets.length).toBe(1);
  });
});
