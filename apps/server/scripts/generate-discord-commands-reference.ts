import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { renderDiscordCommandsReference } from "./discord-commands-reference.ts";

const referencePath = "config/skills/capability-guide/references/discord-commands.md";

await mkdir(dirname(referencePath), { recursive: true });
await writeFile(referencePath, renderDiscordCommandsReference());
