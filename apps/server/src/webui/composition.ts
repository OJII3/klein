import type { WebUiDependencies } from "@klein/webui-api";

import { createSharedMemoryWebAdapter } from "./infrastructure/adapters/shared-memory-web-adapter";
import { createUserMemoryWebAdapter } from "./infrastructure/adapters/user-memory-web-adapter";
import { PinoJsonlReader } from "./infrastructure/pino-jsonl-reader";
import { PiSessionReader } from "./infrastructure/pi/pi-session-reader";
import { PiSkillReader } from "./infrastructure/pi/pi-skill-reader";
import { PiToolUsageReader } from "./infrastructure/pi/pi-tool-usage-reader";
import { ProactivityStoreReader } from "./infrastructure/proactivity-store-reader";
import type { WebUiSourceDependencies } from "./ports/webui-source-dependencies";

export { startWebUi } from "./infrastructure/elysia-webui-app";

export function createWebUiDependencies(source: WebUiSourceDependencies): WebUiDependencies {
  const sharedMemory = createSharedMemoryWebAdapter(source.sharedMemory);
  const userMemory = createUserMemoryWebAdapter(source.userMemory);

  return {
    displayName: source.displayName,
    channelNames: source.channelNames,
    guildNames: source.guildNames,
    ...(sharedMemory ? { memory: sharedMemory, memoryEditor: sharedMemory } : {}),
    ...(userMemory ? { userMemory, userMemoryEditor: userMemory } : {}),
    piSessions: new PiSessionReader(source.agentDir, source.channelNames),
    pinoLogs: new PinoJsonlReader(source.logDirectory),
    toolUsage: new PiToolUsageReader(source.agentDir),
    skills: new PiSkillReader({
      profile: source.profile,
      skillsDirectories: source.skillsDirectories,
      agentDirectory: source.agentDir,
      capabilities: source.skillCapabilities,
    }),
    ...(source.proactivity ? { proactivity: new ProactivityStoreReader(source.proactivity) } : {}),
    ...(source.location ? { location: source.location } : {}),
    ...(source.logger ? { logger: source.logger } : {}),
  };
}
