import type { LocationFix } from "./contract/location";
import type { WebUiDependencies } from "./dependencies";

export function createStubWebUiDependencies(
  overrides: Partial<Omit<WebUiDependencies, "logger">> = {},
): Omit<WebUiDependencies, "logger"> {
  const locationFixes: LocationFix[] = [];
  return {
    displayName: "Klein",
    pinoLogs: { list: async () => ({ items: [], nextCursor: null }) },
    piSessions: {
      list: async () => ({ items: [], nextCursor: null }),
      get: async () => undefined,
    },
    toolUsage: {
      read: async () => ({
        totalCalls: 0,
        totalErrors: 0,
        sessionCount: 0,
        tools: [],
        mcpServers: [],
        daily: [],
      }),
    },
    location: {
      record: async (input) => {
        const fix: LocationFix = { ...input, receivedAt: new Date().toISOString() };
        locationFixes.push(fix);
        return fix;
      },
      latest: async () => locationFixes.at(-1) ?? null,
      recent: async () => [...locationFixes],
    },
    ...overrides,
  };
}
