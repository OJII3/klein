import { resolve } from "node:path";

import type { Logger } from "pino";

import { ConversationInbox } from "@application/conversation/conversation-inbox";
import { FileChannelSessionStateStore } from "@application/conversation/channel-session-state-store";
import { createDiscordStores } from "./bootstrap-discord";
import { TaskCoordinator } from "@shared/kernel/task-coordinator";
import {
  createWatchFetchTool,
  createWatchGitHubApiTool,
  FileScheduledTaskStore,
  QuickJsWatchCheckRunner,
} from "@modules/scheduling/composition";
import { DiscordUserDirectory } from "@modules/discord";
import { FileDiscordUserStore } from "@modules/discord/composition";
import { MarkdownUserMemoryStore } from "@modules/user-memory/composition";
import type { resolveUserMemoryConfig } from "@modules/user-memory";
import { LocationCoordinator } from "@modules/location";
import { FileLocationStore } from "@modules/location/composition";
import { MapService } from "@modules/map";
import {
  NominatimGeocoder,
  NOMINATIM_SEARCH_ENDPOINT,
  OSM_TILE_ENDPOINT,
  OsmTileSource,
  SvgMapRenderer,
  VALHALLA_ROUTE_ENDPOINT,
  ValhallaRoutePlanner,
} from "@modules/map/composition";
import { Sbv2Tts } from "@modules/voice/composition";
import type { AppConfig } from "./config/config-schema";
import { whenEnabled } from "./feature-wiring";

export interface ApplicationStoreDependencies {
  readonly agentDir: string;
  readonly stateDir: string;
  readonly ownerUserId: string | undefined;
  readonly logger: Logger;
  readonly ttsConfig: AppConfig["features"]["tts"];
  readonly userMemoryConfig: ReturnType<typeof resolveUserMemoryConfig>;
  readonly environment: Readonly<Record<string, string | undefined>>;
}

export async function createApplicationStores(dependencies: ApplicationStoreDependencies) {
  const { agentDir, stateDir, ownerUserId, logger, ttsConfig, userMemoryConfig, environment } =
    dependencies;

  const taskCoordinator = new TaskCoordinator();
  const conversationInbox = new ConversationInbox(stateDir);
  const tts = whenEnabled(ttsConfig, (config) => new Sbv2Tts(config.serverUrl));
  const discordUserDirectory = new DiscordUserDirectory(
    new FileDiscordUserStore(resolve(stateDir, "discord-users.json")),
    logger,
  );
  await discordUserDirectory.load();
  const channelSessionStateStore = new FileChannelSessionStateStore(
    resolve(stateDir, "channel-sessions"),
  );
  const scheduledTaskStore = new FileScheduledTaskStore(resolve(stateDir, "schedules"));
  const location = new LocationCoordinator(
    new FileLocationStore(resolve(stateDir, "location", "fixes.json")),
  );
  await location.load();
  const map = new MapService({
    geocoder: new NominatimGeocoder({ endpoint: NOMINATIM_SEARCH_ENDPOINT }),
    routePlanner: new ValhallaRoutePlanner({ endpoint: VALHALLA_ROUTE_ENDPOINT }),
    renderer: new SvgMapRenderer({
      tileSource: new OsmTileSource({
        cacheDirectory: resolve(stateDir, "map-cache", "tiles"),
        endpoint: OSM_TILE_ENDPOINT,
      }),
    }),
    imageDirectory: resolve(stateDir, "maps", "routes"),
  });
  const watchToolCatalog = {
    tools: [
      createWatchFetchTool({ agentDir }),
      ...(ownerUserId ? [createWatchGitHubApiTool({ environment })] : []),
    ],
  };
  const watchCheckRunner = new QuickJsWatchCheckRunner({
    tools: watchToolCatalog.tools,
  });
  const discordStores = await createDiscordStores(stateDir);
  const userMemoryDirectory = whenEnabled(userMemoryConfig, (config) =>
    config.directory ? resolve(config.directory) : resolve(stateDir, "user-memory"),
  );
  const userMemoryStore = userMemoryDirectory
    ? new MarkdownUserMemoryStore(userMemoryDirectory)
    : undefined;

  return {
    taskCoordinator,
    conversationInbox,
    tts,
    discordUserDirectory,
    channelSessionStateStore,
    scheduledTaskStore,
    location,
    map,
    watchToolCatalog,
    watchCheckRunner,
    ...discordStores,
    userMemoryDirectory,
    userMemoryStore,
  };
}
