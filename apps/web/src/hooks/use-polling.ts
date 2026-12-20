import { useEffect } from "preact/hooks";

export function usePolling(
  active: boolean,
  poll: (signal: AbortSignal) => void | Promise<void>,
  intervalMs: number,
): void {
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    let running = false;

    const run = async () => {
      if (running || controller.signal.aborted) return;
      running = true;
      try {
        await poll(controller.signal);
      } finally {
        running = false;
      }
    };

    void run();
    const timer = window.setInterval(() => void run(), intervalMs);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [active, intervalMs, poll]);
}
