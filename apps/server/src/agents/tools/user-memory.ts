import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { DiscordUserResolver } from "@modules/discord/ports/discord-user-resolver";
import { renderUserMemory } from "@modules/user-memory/domain/markdown-user-memory-format";
import type { UserMemoryStore } from "@modules/user-memory/ports/user-memory-store";

const discordIdSchema = Type.String({ minLength: 1, maxLength: 100 });

const userMemoryGetParameters = Type.Object({
  discord_id: discordIdSchema,
});

export type UserMemoryReadAccess =
  | { readonly kind: "owner" }
  | { readonly kind: "self"; readonly requesterUserId: () => string | undefined };

type UserMemoryGetDetails =
  | { readonly resolved: false; readonly found: false; readonly discordId: string }
  | {
      readonly resolved: true;
      readonly found: false;
      readonly discordId: string;
      readonly userId: string;
      readonly denied?: true;
    }
  | {
      readonly resolved: true;
      readonly found: true;
      readonly discordId: string;
      readonly userId: string;
      readonly updatedAt: string;
    };

export function createUserMemoryTools(
  store: UserMemoryStore,
  users: DiscordUserResolver,
  access: UserMemoryReadAccess,
) {
  const description =
    access.kind === "owner"
      ? "Read a Discord user's memory by @username."
      : "Read the full stored memory of the user currently talking to you. Only that user's memory is readable; other users' memories are private. Pass their Discord handle as discord_id.";
  return [
    defineTool<typeof userMemoryGetParameters, UserMemoryGetDetails>({
      name: "user_memory_get",
      label: "Get User Memory",
      description,
      parameters: userMemoryGetParameters,
      exposure: "deferred",
      async execute(_toolCallId, params) {
        let requesterId: string | undefined;
        if (access.kind === "self") {
          requesterId = access.requesterUserId();
          if (requesterId === undefined) {
            return {
              content: [
                {
                  type: "text",
                  text: "user_memory_get is only available while replying to a user message.",
                },
              ],
              details: { resolved: false, found: false, discordId: params.discord_id },
            };
          }
        }

        const user = users.resolve(params.discord_id);
        if (!user) {
          return {
            content: [
              {
                type: "text",
                text: `Discord user not found: ${params.discord_id}. Only users seen in messages can be resolved.`,
              },
            ],
            details: { resolved: false, found: false, discordId: params.discord_id },
          };
        }

        if (access.kind === "self" && user.id !== requesterId) {
          return {
            content: [
              {
                type: "text",
                text: "You can only read the memory of the user currently talking to you. Pass their Discord handle.",
              },
            ],
            details: {
              resolved: true,
              found: false,
              discordId: user.username,
              userId: user.id,
              denied: true,
            },
          };
        }

        const memory = await store.read(user.id);
        if (!memory) {
          return {
            content: [
              {
                type: "text",
                text: `No user memory recorded yet for @${user.username}.`,
              },
            ],
            details: {
              resolved: true,
              found: false,
              discordId: user.username,
              userId: user.id,
            },
          };
        }

        return {
          content: [{ type: "text", text: renderUserMemory(memory) }],
          details: {
            resolved: true,
            found: true,
            discordId: user.username,
            userId: user.id,
            updatedAt: memory.updatedAt,
          },
        };
      },
    }),
  ];
}
