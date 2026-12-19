import { useEffect } from "preact/hooks";

export function usePolling(
  active: boolean,
  poll: () => void | Promise<void>,
  intervalMs: number,
): void {
  useEffect(() => {
    if (!active) return undefined;

    void poll();
    const timer = window.setInterval(() => void poll(), intervalMs);
    return () => window.clearInterval(timer);
  }, [active, intervalMs, poll]);
}
