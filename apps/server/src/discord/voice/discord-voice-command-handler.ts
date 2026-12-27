import { createEphemeralTextContainerMessage } from "@discord/discord-component-message";
import type { DiscordChatInputInteraction } from "@discord/discord-js-interaction-types";
import type { DiscordVoiceChatController } from "./discord-voice-chat-controller";

export class DiscordVoiceCommandHandler {
  constructor(private readonly voiceChatController?: DiscordVoiceChatController) {}

  async handle(interaction: DiscordChatInputInteraction): Promise<void> {
    if (this.voiceChatController) {
      await this.voiceChatController.handleCommand(interaction);
    } else {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          interaction.inGuild()
            ? "VC会話は無効です。"
            : "このコマンドはサーバー内でのみ使用できます。",
          "danger",
        ),
      );
    }
  }
}
