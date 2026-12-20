import { useEffect, useState } from "preact/hooks";

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

export class RequestGate {
  private controller: AbortController | null = null;
  private detachParent: (() => void) | null = null;

  begin(parent?: AbortSignal): AbortController {
    this.cancel();
    const controller = new AbortController();
    this.controller = controller;
    if (parent) {
      const onAbort = () => controller.abort();
      if (parent.aborted) {
        controller.abort();
      } else {
        parent.addEventListener("abort", onAbort, { once: true });
        this.detachParent = () => parent.removeEventListener("abort", onAbort);
      }
    }
    return controller;
  }

  cancel(): void {
    this.releaseParent();
    this.controller?.abort();
    this.controller = null;
  }

  isCurrent(controller: AbortController): boolean {
    return this.controller === controller && !controller.signal.aborted;
  }

  finish(controller: AbortController): void {
    if (this.controller !== controller) return;
    this.releaseParent();
    this.controller = null;
  }

  private releaseParent(): void {
    this.detachParent?.();
    this.detachParent = null;
  }
}

export function useRequestGate(): RequestGate {
  const [gate] = useState(() => new RequestGate());
  useEffect(() => () => gate.cancel(), [gate]);
  return gate;
}
