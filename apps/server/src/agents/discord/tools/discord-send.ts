import { Type } from "typebox";

import { normalizeEscapedNewlines } from "@modules/discord/domain/discord-text";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import { singleTextField } from "../../core/surface-text-adapter";
import { PROMISE_BLOCK_ERROR, type PromiseGuard } from "../../tools/promise-guard";
import { defineSurfaceTool } from "./surface-tool";

// Why: Discord renders the typing indicator asynchronously, so the message must wait briefly after sendTyping or the indicator may not be visible before the message arrives.
const TYPING_INDICATOR_VISIBLE_MS = 1_000;

export function createDiscordSendTool(
  channelApi: Pick<DiscordChannelApi, "sendMessage" | "sendTyping">,
  channelId: Parameters<DiscordChannelApi["sendMessage"]>[0],
  guard?: PromiseGuard,
  onMessageSent?: () => void,
) {
  return defineSurfaceTool(
    {
      name: "discord_send",
      label: "Send Discord Message",
      exposure: "direct",
      description: "Send a user-visible message to the current Discord conversation.",
      parameters: Type.Object({
        content: Type.String({ minLength: 1 }),
      }),
      async execute(_toolCallId, params) {
        const content = normalizeEscapedNewlines(params.content);
        const decision = await guard?.check(content);
        if (decision?.action === "block") {
          throw new Error(PROMISE_BLOCK_ERROR);
        }
        const typingShown = await channelApi.sendTyping(channelId).then(
          () => true,
          () => false,
        );
        if (typingShown) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, TYPING_INDICATOR_VISIBLE_MS);
          });
        }
        const sent = await channelApi.sendMessage(channelId, content);
        const messageIds = Array.isArray(sent) ? sent : [];
        onMessageSent?.();

        return {
          content: [
            {
              type: "text",
              text: `The message was sent to Discord.\nSent content:\n${content}`,
            },
          ],
          details: { content, ...(messageIds.length > 0 ? { messageIds } : {}) },
        };
      },
    },
    {
      primary: true,
      outcome: "Sent a message to Discord.",
      rewriteText: singleTextField("content"),
    },
  );
}
