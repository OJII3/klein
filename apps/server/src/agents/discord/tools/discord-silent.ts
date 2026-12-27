import { Type } from "typebox";

import { defineSilentTool } from "@agents/core/silent-tool";

export function createDiscordSilentTool() {
  return defineSilentTool({
    name: "discord_silent",
    label: "Stay Silent in Discord",
    exposure: "direct",
    description:
      "Declare that this turn needs no Discord reply. Use this instead of a Discord surface tool " +
      "when no reply is needed; every turn must end with a successful Discord surface tool call or this tool. " +
      "Assistant text is never delivered to Discord.",
    parameters: Type.Object({}),
    async execute() {
      return {
        content: [
          {
            type: "text",
            text: "This turn is marked silent. End the turn now.",
          },
        ],
        details: {},
      };
    },
  });
}
