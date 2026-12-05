import { isRecord, parseJson } from "./helpers";

const COMMAND_TIMEOUT_MS = 15_000;

interface PendingCommand {
  readonly method: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class CdpConnection {
  private readonly pending = new Map<number, PendingCommand>();
  private nextId = 1;

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") this.receive(event.data);
    });
    socket.addEventListener("close", () => {
      this.rejectAll(new Error("The browser connection closed."));
    });
  }

  static connect(url: string): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error("The browser connection timed out."));
      }, COMMAND_TIMEOUT_MS);

      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(new CdpConnection(socket));
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          socket.close();
          reject(new Error("The browser connection failed."));
        },
        { once: true },
      );
    });
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = this.nextId;
      this.nextId += 1;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The browser did not respond to ${method}.`));
      }, COMMAND_TIMEOUT_MS);
      this.pending.set(id, { method, resolve, reject, timer });
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error(`The browser did not accept ${method}.`));
      }
    });
  }

  close(): void {
    this.rejectAll(new Error("The browser connection closed."));
    this.socket.close();
  }

  private receive(raw: string): void {
    const message = parseJson(raw);
    if (!isRecord(message) || typeof message.id !== "number") return;

    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (isRecord(message.error)) {
      const detail = typeof message.error.message === "string" ? `: ${message.error.message}` : "";
      pending.reject(new Error(`Browser command failed: ${pending.method}${detail}`));
    } else {
      pending.resolve(message.result);
    }
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
