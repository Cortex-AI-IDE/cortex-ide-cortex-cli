/**
 * Slack Socket Mode over Bun's WebSocket.
 *
 * Socket Mode is an outgoing `wss://` connection, so there is no public URL,
 * no inbound port and no server. Slack sends envelopes:
 *
 *   { type: "hello" }
 *   { type: "disconnect", reason: "..." }
 *   { type: "events_api", envelope_id: "...", payload: { event: ... } }
 *
 * Every envelope with an `envelope_id` MUST be acknowledged before it is
 * handled: Slack redelivers anything it does not see acked, so handling first
 * and acking later causes duplicate prompts.
 */

export interface SlackEventEnvelope {
  type?: string;
  envelope_id?: string;
  payload?: {
    event?: SlackMessageEvent;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface SlackMessageEvent {
  type?: string;
  subtype?: string;
  channel?: string;
  channel_type?: string;
  user?: string;
  text?: string;
  ts?: string;
  bot_id?: string;
  thread_ts?: string;
  files?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

/** The small part of the WebSocket API this client needs. */
export interface SocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type SocketFactory = (url: string) => SocketLike;

export type SocketState = "connecting" | "connected" | "disconnected";

export interface SlackSocketOptions {
  openUrl: () => Promise<string | null>;
  onEvent: (event: SlackMessageEvent) => void;
  onState?: (state: SocketState) => void;
  /** Test seam; defaults to the runtime's global WebSocket. */
  socketFactory?: SocketFactory;
  /** Reconnect backoff cap, ms. */
  maxBackoffMs?: number;
  /** Reconnect when nothing has arrived for this long, ms (Slack pings keep it alive). */
  idleTimeoutMs?: number;
}

const DEFAULT_MAX_BACKOFF_MS = 60_000;
const DEFAULT_IDLE_TIMEOUT_MS = 180_000;

export class SlackSocketMode {
  private readonly options: SlackSocketOptions;
  private socket: SocketLike | null = null;
  private stopped = true;
  private backoffMs = 2_000;
  private lastMessageAt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private state: SocketState = "disconnected";

  constructor(options: SlackSocketOptions) {
    this.options = options;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearReconnect();
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.closeSocket();
    this.setState("disconnected");
  }

  getState(): SocketState {
    return this.state;
  }

  private setState(state: SocketState): void {
    if (this.state === state) return;
    this.state = state;
    this.options.onState?.(state);
  }

  private connect(): void {
    if (this.stopped) return;
    this.setState("connecting");

    void this.options.openUrl().then((url) => {
      if (this.stopped) return;
      if (!url) {
        this.scheduleReconnect();
        return;
      }

      const WebSocketCtor = (globalThis as unknown as { WebSocket?: new (url: string) => SocketLike }).WebSocket;
      const factory =
        this.options.socketFactory ??
        (WebSocketCtor
          ? (target: string) => new WebSocketCtor(target)
          : () => {
              throw new Error("This runtime has no WebSocket; Cortex CLI needs Bun.");
            });
      let socket: SocketLike;
      try {
        socket = factory(url);
      } catch {
        this.scheduleReconnect();
        return;
      }

      this.socket = socket;
      this.lastMessageAt = Date.now();

      socket.onopen = () => {
        // Slack is not ready until the `hello` envelope, but the socket is up.
        this.lastMessageAt = Date.now();
      };

      socket.onmessage = (event) => {
        this.lastMessageAt = Date.now();
        this.handleRaw(event.data);
      };

      socket.onerror = () => {
        // The close handler does the reconnect; this only makes sure a socket
        // that never opens does not sit forever.
        this.closeSocket();
        this.scheduleReconnect();
      };

      socket.onclose = () => {
        this.socket = null;
        this.setState("disconnected");
        this.scheduleReconnect();
      };

      const idleTimeout = this.options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
      this.watchdogTimer = setInterval(
        () => {
          if (this.stopped || !this.socket) return;
          if (Date.now() - this.lastMessageAt > idleTimeout) {
            this.closeSocket();
            this.scheduleReconnect();
          }
        },
        Math.min(30_000, Math.max(1000, Math.floor(idleTimeout / 3))),
      );
    });
  }

  /** Parse one frame, acknowledge it, then dispatch. */
  private handleRaw(raw: unknown): void {
    const text = typeof raw === "string" ? raw : String(raw ?? "");
    let envelope: SlackEventEnvelope;
    try {
      envelope = JSON.parse(text) as SlackEventEnvelope;
    } catch {
      return;
    }
    this.handleEnvelope(envelope, (data) => this.socket?.send(data));
  }

  /**
   * Exposed for tests: ack first, then act. A `hello` marks the connection
   * ready; `disconnect` asks for a reconnect; `events_api` carries messages.
   */
  handleEnvelope(envelope: SlackEventEnvelope, send: (data: string) => void): void {
    const type = envelope.type;
    if (envelope.envelope_id) {
      // Ack before any work. Slack redelivers unacked envelopes.
      send(JSON.stringify({ envelope_id: envelope.envelope_id }));
    }

    if (type === "hello") {
      this.backoffMs = 2_000;
      this.setState("connected");
      return;
    }

    if (type === "disconnect") {
      this.closeSocket();
      this.scheduleReconnect();
      return;
    }

    if (type === "events_api") {
      const event = envelope.payload?.event;
      if (event) this.options.onEvent(event);
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const wait = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, this.options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, wait);
  }

  private clearReconnect(): void {
    if (!this.reconnectTimer) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private closeSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close(1000, "cortex stopping");
    } catch {
      /* already closed */
    }
  }
}
