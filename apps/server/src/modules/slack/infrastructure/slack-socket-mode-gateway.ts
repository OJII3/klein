import type { Logger } from "pino";

import { isRecord } from "@shared/kernel/type-guards";

import { SlackMessageIngest } from "../application/slack-message-ingest";
import type { SlackApi } from "../ports/slack-api";
import type { SlackGateway, SlackMessageHandler } from "../ports/slack-gateway";
import { toSlackMessage, toSlackMessageEvent } from "./slack-event-adapter";

const DEFAULT_RECONNECT_DELAY_MS = 5_000;
const CONNECT_TIMEOUT_MS = 15_000;

export interface SlackSocket {
  readonly readyState: number;
  addEventListener(type: "open", listener: () => void, options?: { once?: boolean }): void;
  addEventListener(type: "error", listener: () => void, options?: { once?: boolean }): void;
  addEventListener(
    type: "close",
    listener: (event: { code: number }) => void,
    options?: { once?: boolean },
  ): void;
  addEventListener(
    type: "message",
    listener: (event: { data: unknown }) => void,
    options?: { once?: boolean },
  ): void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface SlackSocketModeGatewayOptions {
  readonly api: Pick<SlackApi, "authTest" | "openSocketModeConnection">;
  readonly logger: Logger;
  readonly createSocket?: (url: string) => SlackSocket;
  readonly reconnectDelayMs?: number;
}

export class SlackSocketModeGateway implements SlackGateway {
  private readonly createSocket: (url: string) => SlackSocket;
  private readonly reconnectDelayMs: number;
  private socket: SlackSocket | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private ingest: SlackMessageIngest | undefined;
  private selfUserId: string | undefined;
  private connecting = false;
  private stopped = true;

  constructor(private readonly options: SlackSocketModeGatewayOptions) {
    this.createSocket = options.createSocket ?? ((url) => new WebSocket(url));
    this.reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
  }

  async start(onMessage: SlackMessageHandler): Promise<void> {
    this.stopped = false;
    const identity = await this.options.api.authTest();
    this.selfUserId = identity.userId;
    this.ingest = new SlackMessageIngest({ selfUserId: identity.userId, onMessage });
    this.options.logger.info(
      {
        event: "slack_socket_mode_starting",
        teamId: identity.teamId,
        userId: identity.userId,
      },
      "Starting Slack Socket Mode",
    );
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    const socket = this.socket;
    this.socket = undefined;
    socket?.close(1000, "Klein shutting down");
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.connecting) return;
    this.connecting = true;

    try {
      const url = await this.options.api.openSocketModeConnection();
      if (this.stopped) return;

      const socket = this.createSocket(url);
      this.socket = socket;
      socket.addEventListener("message", (event) => {
        void this.handleFrame(event.data).catch((error: unknown) => {
          this.options.logger.warn(
            { err: error, event: "slack_socket_mode_frame_failed" },
            "Failed to handle a Slack Socket Mode frame",
          );
        });
      });
      socket.addEventListener("error", () => this.handleDisconnect(socket, "error"));
      socket.addEventListener("close", (event) =>
        this.handleDisconnect(socket, `close:${event.code}`),
      );

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("Timed out connecting to Slack Socket Mode")),
          CONNECT_TIMEOUT_MS,
        );
        socket.addEventListener(
          "open",
          () => {
            clearTimeout(timeout);
            resolve();
          },
          { once: true },
        );
        socket.addEventListener(
          "error",
          () => {
            clearTimeout(timeout);
            reject(new Error("Slack Socket Mode connection failed"));
          },
          { once: true },
        );
        socket.addEventListener(
          "close",
          () => {
            clearTimeout(timeout);
            reject(new Error("Slack Socket Mode closed before connecting"));
          },
          { once: true },
        );
      });

      if (this.stopped) {
        socket.close(1000, "Klein shutting down");
        return;
      }
      this.options.logger.info(
        { event: "slack_socket_mode_connected" },
        "Connected to Slack Socket Mode",
      );
    } catch (error) {
      this.options.logger.warn(
        { err: error, event: "slack_socket_mode_connect_failed" },
        "Failed to connect to Slack Socket Mode",
      );
      this.scheduleReconnect();
    } finally {
      this.connecting = false;
    }
  }

  private async handleFrame(data: unknown): Promise<void> {
    if (typeof data !== "string") return;

    let frame: unknown;
    try {
      frame = JSON.parse(data);
    } catch {
      this.options.logger.warn(
        { event: "slack_socket_mode_invalid_frame" },
        "Ignored an invalid Slack Socket Mode frame",
      );
      return;
    }
    if (!isRecord(frame) || typeof frame.type !== "string") return;

    switch (frame.type) {
      case "hello":
        return;
      case "events_api":
        await this.handleEventsApiFrame(frame);
        return;
      case "disconnect": {
        const reason = typeof frame.reason === "string" ? frame.reason : "unknown";
        this.options.logger.warn(
          { event: "slack_socket_mode_disconnect_requested", reason },
          "Slack requested a Socket Mode reconnect",
        );
        this.socket?.close(1000, "Slack requested reconnect");
        return;
      }
      default:
        this.options.logger.debug(
          { event: "slack_socket_mode_frame_ignored", type: frame.type },
          "Ignored an unsupported Slack Socket Mode frame",
        );
    }
  }

  private async handleEventsApiFrame(frame: Record<string, unknown>): Promise<void> {
    const envelopeId = typeof frame.envelope_id === "string" ? frame.envelope_id : undefined;
    if (envelopeId) this.acknowledge(envelopeId);

    const payload = frame.payload;
    if (!isRecord(payload) || payload.type !== "event_callback") return;
    const event = toSlackMessageEvent(payload.event);
    if (!event) return;

    const selfUserId = this.selfUserId;
    if (!selfUserId) return;
    const message = toSlackMessage(event, selfUserId);
    if (!message) return;
    const ingested = await this.ingest?.handle(message);
    if (ingested === false) {
      this.options.logger.debug(
        {
          channelId: message.channelId,
          event: "slack_message_ignored",
          messageTs: message.id,
        },
        "Ignored a Slack message",
      );
    }
  }

  private acknowledge(envelopeId: string): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== 1) return;
    socket.send(JSON.stringify({ envelope_id: envelopeId }));
  }

  private handleDisconnect(socket: SlackSocket, reason: string): void {
    if (this.socket !== socket) return;
    this.socket = undefined;
    if (this.stopped) return;
    this.options.logger.warn(
      { event: "slack_socket_mode_disconnected", reason },
      "Slack Socket Mode disconnected",
    );
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, this.reconnectDelayMs);
  }
}
