import { Type } from "typebox";

import {
  normalizeEscapedNewlines,
  resolveDiscordUsernameMentions,
  type DiscordChannelApi,
  type DiscordUserResolver,
} from "@modules/discord";
import { singleTextField } from "@agents/core/surface-text-adapter";
import { PROMISE_BLOCK_ERROR, type PromiseGuard } from "@agents/tools/promise-guard";
import { appendUnresolvedMentionNote } from "./discord-mention-note";
import { defineSurfaceTool } from "./surface-tool";

// Why: Discord renders the typing indicator asynchronously, so the message must wait briefly after sendTyping or the indicator may not be visible before the message arrives.
const TYPING_INDICATOR_VISIBLE_MS = 1_000;

export function createDiscordSendTool(
  channelApi: Pick<DiscordChannelApi, "sendMessage" | "sendTyping">,
  channelId: Parameters<DiscordChannelApi["sendMessage"]>[0],
  guard?: PromiseGuard,
  onMessageSent?: () => void,
  discordUserResolver?: DiscordUserResolver,
) {
  return defineSurfaceTool(
    {
      name: "discord_send",
      label: "Send Discord Message",
      exposure: "direct",
      description:
        "Send a user-visible message to the current Discord conversation. " +
        "Write @username exactly as shown (case-sensitive) to mention a Discord user whose username you have seen in messages; " +
        "only usernames resolve, not display names, and unknown handles stay plain text.",
      parameters: Type.Object({
        content: Type.String({
          minLength: 1,
          description: "Message text. Use @username to mention a known Discord user.",
        }),
      }),
      async execute(_toolCallId, params) {
        const normalized = normalizeEscapedNewlines(params.content);
        const mentions = discordUserResolver
          ? resolveDiscordUsernameMentions(normalized, (username) =>
              discordUserResolver.resolve(username),
            )
          : { content: normalized, unresolvedUsernames: [] };
        const content = mentions.content;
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
              text: appendUnresolvedMentionNote(
                `The message was sent to Discord.\nSent content:\n${content}`,
                mentions.unresolvedUsernames,
              ),
            },
          ],
          details: {
            content,
            ...(messageIds.length > 0 ? { messageIds } : {}),
            ...(mentions.unresolvedUsernames.length > 0
              ? { unresolvedUsernames: mentions.unresolvedUsernames }
              : {}),
          },
        };
      },
    },
    {
      primary: true,
      rewriteText: singleTextField("content"),
    },
  );
}
