import { Type } from "typebox";

import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { SurfaceTextAdapter } from "../../core/surface-text-adapter";
import { defineSurfaceTool } from "./surface-tool";

export const DISCORD_ASK_TEXT_ADAPTER: SurfaceTextAdapter = {
  extract(input) {
    const { question, options } = input;
    if (typeof question !== "string" || !isStringArray(options)) return [];
    return [question, ...options];
  },
  replace(input, texts) {
    const { question, options } = input;
    if (typeof question !== "string" || !isStringArray(options)) return input;
    if (texts.length !== options.length + 1) return input;
    const [nextQuestion, ...nextOptions] = texts;
    if (nextQuestion === undefined) return input;
    return { ...input, question: nextQuestion, options: nextOptions };
  },
};

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function createDiscordAskTool(
  channelApi: Pick<DiscordChannelApi, "sendChoices">,
  channelId: string,
  requesterUserId: () => string | undefined,
  onMessageSent?: () => void,
) {
  return defineSurfaceTool(
    {
      name: "discord_ask",
      label: "Ask with Discord Buttons",
      exposure: "model-only",
      description:
        "Post a question with 2 to 5 selectable buttons to the current Discord conversation. " +
        "The answer arrives later as a new user message, so do not wait for it in this turn.",
      parameters: Type.Object({
        question: Type.String({ minLength: 1, maxLength: 2_000 }),
        options: Type.Array(Type.String({ minLength: 1, maxLength: 80 }), {
          minItems: 2,
          maxItems: 5,
        }),
      }),
      async execute(_toolCallId, params) {
        const userId = requesterUserId();
        if (!userId) {
          throw new Error("discord_ask is only available during a turn started by a Discord user");
        }

        const messageId = await channelApi.sendChoices(channelId, {
          question: params.question,
          options: params.options,
          requesterUserId: userId,
        });
        onMessageSent?.();

        return {
          content: [
            {
              type: "text",
              text:
                "The question was posted to Discord with selectable buttons.\n" +
                "The answer will arrive later as a new user message. Do not wait for it or repeat the question.\n" +
                `Question: ${params.question}\n` +
                `Options: ${params.options.join(", ")}`,
            },
          ],
          details: { messageId },
        };
      },
    },
    {
      outcome: "Asked a question in Discord.",
      rewriteText: DISCORD_ASK_TEXT_ADAPTER,
    },
  );
}
