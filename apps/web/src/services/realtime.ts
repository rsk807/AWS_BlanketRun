/**
 * Live updates from AppSync Events (namespace `village`).
 *
 * Events are hints that something changed, never the data itself: on each one
 * the app re-reads the API, which applies the caller's role and scope. Events
 * can repeat or arrive out of order after a retry, so re-reading is the safe
 * response. Polling keeps running underneath, so a dropped socket only makes
 * updates slower, never wrong.
 *
 * Protocol: https://docs.aws.amazon.com/appsync/latest/eventapi/event-api-websocket-protocol.html
 */

export interface RealtimeConfig {
  httpHost: string;
  realtimeHost: string;
  channel: string;
}

export type RealtimeState = "connecting" | "live" | "offline";

interface Options {
  config: RealtimeConfig;
  /** The user's current Cognito access token (refreshed by the caller). */
  token: () => Promise<string | null>;
  onEvent: (type: string) => void;
  onState: (state: RealtimeState) => void;
  /** Injected in tests. */
  socket?: (url: string, protocols: string[]) => WebSocket;
}

/** Base64url without padding, as the header subprotocol needs. */
export function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function authHeader(config: RealtimeConfig, token: string) {
  return { host: config.httpHost, Authorization: token };
}

/** Connects and stays connected (with backoff) until the returned function is called. */
export function connectRealtime(opts: Options): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let attempt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let kaTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutMs = 300_000;

  const open = async () => {
    if (stopped) return;
    opts.onState("connecting");
    const token = await opts.token();
    if (stopped) return;
    if (!token) return scheduleRetry();
    const header = base64Url(JSON.stringify(authHeader(opts.config, token)));
    const url = `wss://${opts.config.realtimeHost}/event/realtime`;
    const make = opts.socket ?? ((u: string, p: string[]) => new WebSocket(u, p));
    try {
      ws = make(url, ["aws-appsync-event-ws", `header-${header}`]);
    } catch {
      return scheduleRetry();
    }
    const subscriptionId = crypto.randomUUID();
    const armKeepAlive = () => {
      clearTimeout(kaTimer);
      // No keep-alive within the server's timeout means the link is dead.
      kaTimer = setTimeout(() => ws?.close(), timeoutMs);
    };
    ws.addEventListener("open", () => ws?.send(JSON.stringify({ type: "connection_init" })));
    ws.addEventListener("message", (msg: MessageEvent) => {
      let data: { type?: string; id?: string; event?: unknown; connectionTimeoutMs?: number };
      try {
        data = JSON.parse(String(msg.data)) as typeof data;
      } catch {
        return;
      }
      if (data.type === "connection_ack") {
        timeoutMs = data.connectionTimeoutMs ?? timeoutMs;
        armKeepAlive();
        ws?.send(
          JSON.stringify({
            type: "subscribe",
            id: subscriptionId,
            channel: opts.config.channel,
            authorization: authHeader(opts.config, token),
          }),
        );
      } else if (data.type === "ka") {
        armKeepAlive();
      } else if (data.type === "subscribe_success" && data.id === subscriptionId) {
        attempt = 0;
        opts.onState("live");
      } else if (data.type === "data" && data.id === subscriptionId) {
        let type = "changed";
        try {
          const ev = JSON.parse(String(data.event)) as { type?: unknown };
          if (typeof ev.type === "string") type = ev.type;
        } catch {
          // Still a change signal.
        }
        opts.onEvent(type);
      } else if (data.type === "subscribe_error" || data.type === "connection_error" || data.type === "error") {
        ws?.close();
      }
    });
    ws.addEventListener("close", () => {
      clearTimeout(kaTimer);
      ws = null;
      if (!stopped) scheduleRetry();
    });
    ws.addEventListener("error", () => ws?.close());
  };

  function scheduleRetry() {
    opts.onState("offline");
    if (stopped) return;
    attempt = Math.min(attempt + 1, 6);
    // 2 s, 4 s … up to about 2 minutes, with jitter.
    const delay = Math.min(120_000, 1000 * 2 ** attempt) * (0.5 + Math.random() / 2);
    retryTimer = setTimeout(() => void open(), delay);
  }

  void open();
  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    clearTimeout(kaTimer);
    ws?.close();
  };
}
