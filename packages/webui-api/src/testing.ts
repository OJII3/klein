import type { WebUiDependencies } from "./dependencies";

export function createStubWebUiDependencies(
  overrides: Partial<Omit<WebUiDependencies, "logger">> = {},
): Omit<WebUiDependencies, "logger"> {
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
    ...overrides,
  };
}
