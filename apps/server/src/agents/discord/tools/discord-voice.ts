import { Type } from "typebox";

import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { TextToSpeech } from "@modules/tts/ports/text-to-speech";
import { singleTextField } from "../../core/surface-text-adapter";
import { defineSurfaceTool } from "./surface-tool";

export function createDiscordVoiceTool(
  channelApi: Pick<DiscordChannelApi, "sendAudio" | "sendTyping">,
  channelId: Parameters<DiscordChannelApi["sendMessage"]>[0],
  tts: TextToSpeech,
  onMessageSent?: () => void,
) {
  return defineSurfaceTool(
    {
      name: "discord_voice",
      label: "Send Discord Voice Message",
      exposure: "model-only",
      description: "Convert text to speech and send it as an audio attachment to Discord.",
      parameters: Type.Object({ text: Type.String({ minLength: 1 }) }),
      async execute(_toolCallId, params) {
        await channelApi.sendTyping(channelId);
        const audio = await tts.synthesize(params.text);
        await channelApi.sendAudio(channelId, audio, "voice.wav");
        onMessageSent?.();
        return {
          content: [{ type: "text", text: `Sent a voice message containing: ${params.text}` }],
          details: {},
        };
      },
    },
    {
      outcome: "Sent a voice message to Discord.",
      rewriteText: singleTextField("text"),
    },
  );
}
