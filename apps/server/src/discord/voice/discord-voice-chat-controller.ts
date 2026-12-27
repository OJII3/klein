import type { Logger } from "pino";
import { SlashCommandBuilder } from "discord.js";
import type { DiscordGatewayAdapterCreator } from "@discordjs/voice";
import type { AsrClient } from "@modules/voice/ports/asr-client";
import type { TextToSpeech } from "@modules/voice/ports/text-to-speech";

import type { DiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { VoiceActivityDetector } from "@modules/voice/ports/voice-activity-detector";
import type {
  VoiceChatConversation,
  VoiceChatConversationFactory,
} from "@modules/voice/ports/voice-chat-conversation";
import {
  createEphemeralTextContainerMessage,
  createTextContainerMessage,
  type DiscordContainerMessage,
  type DiscordInteractionMessage,
  type DiscordMessageTone,
} from "../discord-component-message";
import {
  DiscordVoiceCaptureSession,
  type DiscordVoiceCaptureSessionOptions,
} from "./discord-voice-capture-session";

export const VOICE_COMMAND = new SlashCommandBuilder()
  .setName("voice")
  .setDescription("VC音声を使った会話を開始・終了します")
  .setDMPermission(false)
  .addSubcommand((command) => command.setName("join").setDescription("VCに参加して会話を開始"))
  .addSubcommand((command) => command.setName("leave").setDescription("VCから退出して会話を終了"));

export interface VoiceCaptureSession {
  start(): Promise<void>;
  stop(): Promise<void>;
  speakInBackground(text: string, toolCallId?: string): Promise<void>;
}

export interface VoiceChatCommandInteraction {
  readonly guildId: string | null;
  readonly channelId: string;
  readonly user: { readonly id: string; readonly bot: boolean };
  readonly options: { getSubcommand(): string };
  readonly channel: {
    readonly id: string;
    readonly parentId?: string | null;
    isThread(): boolean;
  } | null;
  readonly guild: {
    readonly members: {
      fetch(userId: string): Promise<{
        readonly displayName: string;
        readonly user: { readonly username: string };
        readonly voice: { readonly channel: { readonly id: string } | null };
      }>;
    };
    readonly voiceAdapterCreator: DiscordGatewayAdapterCreator;
  } | null;
  inGuild(): boolean;
  reply(options: DiscordInteractionMessage): Promise<unknown>;
  deferReply(options: { ephemeral: boolean }): Promise<unknown>;
  editReply(options: DiscordInteractionMessage): Promise<unknown>;
}

export interface DiscordVoiceChatControllerOptions {
  readonly asr: AsrClient;
  readonly characterName: string;
  readonly language: string;
  readonly conversationFactory: VoiceChatConversationFactory;
  readonly createSession?: (options: DiscordVoiceCaptureSessionOptions) => VoiceCaptureSession;
  readonly createVad?: () => Promise<VoiceActivityDetector>;
  readonly tts?: TextToSpeech;
}

interface ActiveVoiceChat {
  readonly conversation: VoiceChatConversation;
  readonly session: VoiceCaptureSession;
  readonly userId: string;
  readonly voiceChannelId: string;
}

interface SendableChannel {
  send(options: DiscordContainerMessage): Promise<unknown>;
}

function isSendableChannel(value: unknown): value is SendableChannel {
  return (
    typeof value === "object" &&
    value !== null &&
    "send" in value &&
    typeof value.send === "function"
  );
}

export class DiscordVoiceChatController {
  private readonly sessions = new Map<string, ActiveVoiceChat>();
  private readonly logger?: Logger;
  private readonly characterName: string;

  constructor(
    private readonly accessPolicy: DiscordAccessPolicy,
    logger: Logger | undefined,
    private readonly options: DiscordVoiceChatControllerOptions,
  ) {
    const characterName = options.characterName.trim();
    if (!characterName) {
      throw new Error("characterName is required");
    }
    this.characterName = characterName;
    this.logger = logger?.child({ component: "discord-voice-chat-controller" });
  }

  async handleCommand(interaction: VoiceChatCommandInteraction): Promise<void> {
    const guildId = interaction.guildId;
    if (!interaction.inGuild() || !guildId) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "このコマンドはサーバー内でのみ使用できます。",
          "danger",
        ),
      );
      return;
    }

    this.logger?.info(
      {
        event: "discord_voice_chat_command_received",
        guildId,
        userId: interaction.user.id,
        subcommand: interaction.options.getSubcommand(),
      },
      "Received a voice chat command",
    );
    if (interaction.options.getSubcommand() === "leave") {
      await this.leave(interaction, guildId);
      return;
    }

    if (this.sessions.has(guildId)) {
      await interaction.reply(
        createEphemeralTextContainerMessage("このサーバーでは既にVC会話中です。", "warning"),
      );
      return;
    }
    if (!this.options.tts) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "VC会話を利用するにはTTSサーバーを設定してください。",
          "danger",
        ),
      );
      return;
    }

    const guild = interaction.guild;
    if (!guild) return;
    const member = await guild.members.fetch(interaction.user.id);
    const voiceChannel = member.voice.channel;
    if (!voiceChannel) {
      await interaction.reply(
        createEphemeralTextContainerMessage("先にVCへ参加してください。", "danger"),
      );
      return;
    }
    if (!interaction.channel || !isSendableChannel(interaction.channel)) {
      await interaction.reply(
        createEphemeralTextContainerMessage("VC会話の投稿先を取得できません。", "danger"),
      );
      return;
    }
    const announcementChannel = interaction.channel;

    const textThread = interaction.channel.isThread() ? interaction.channel : undefined;
    const textChannelId = textThread?.parentId ?? interaction.channelId;
    if (
      !this.accessPolicy.canReceive({
        guildId,
        channelId: textChannelId,
        threadId: textThread?.id,
        userId: interaction.user.id,
        userIsBot: interaction.user.bot,
      })
    ) {
      await interaction.reply(
        createEphemeralTextContainerMessage("このチャンネルではVC会話を利用できません。", "danger"),
      );
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    let session: VoiceCaptureSession | undefined;
    let conversation: VoiceChatConversation | undefined;
    try {
      const createSession =
        this.options.createSession ??
        ((sessionOptions: DiscordVoiceCaptureSessionOptions) =>
          new DiscordVoiceCaptureSession(sessionOptions));
      session = createSession({
        adapterCreator: guild.voiceAdapterCreator,
        asr: this.options.asr,
        ...(this.options.createVad ? { createVad: this.options.createVad } : {}),
        guildId,
        language: this.options.language,
        logger: this.logger,
        onTranscript: (text, requestId) =>
          conversation?.handleTranscript(text, requestId) ?? Promise.resolve(),
        onError: (error) => {
          if (this.sessions.get(guildId)?.session !== session) return;
          this.sessions.delete(guildId);
          void session?.stop();
          this.logger?.warn(
            { err: error, event: "discord_voice_chat_session_ended", guildId },
            "Stopped the voice conversation after an ASR failure",
          );
          void this.stopConversationSafely(conversation, guildId);
        },
        tts: this.options.tts,
        userId: interaction.user.id,
        voiceChannelId: voiceChannel.id,
      });
      conversation = await this.options.conversationFactory.create({
        channelId: interaction.channelId,
        guildId,
        parentChannelId: textThread?.parentId ?? undefined,
        speak: (text, toolCallId) =>
          session?.speakInBackground(text, toolCallId) ?? Promise.resolve(),
        threadId: textThread?.id,
        user: {
          bot: interaction.user.bot,
          displayName: member.displayName,
          id: interaction.user.id,
          username: member.user.username,
        },
        voiceChannelId: voiceChannel.id,
      });
      this.sessions.set(guildId, {
        conversation,
        session,
        userId: interaction.user.id,
        voiceChannelId: voiceChannel.id,
      });
      await session.start();
      this.logger?.info(
        {
          event: "discord_voice_chat_started",
          guildId,
          voiceChannelId: voiceChannel.id,
          userId: interaction.user.id,
        },
        "Started the voice conversation",
      );
      await interaction.editReply(
        createTextContainerMessage("VCに参加しました。返答を音声で読み上げます。", "success"),
      );
      await this.sendAnnouncement(
        announcementChannel,
        "VCに参加しました",
        `<#${voiceChannel.id}> に${this.characterName}が参加しました。\n開始した人: <@${interaction.user.id}>`,
        "success",
        guildId,
      );
    } catch (error) {
      this.sessions.delete(guildId);
      await Promise.allSettled([session?.stop(), conversation?.stop()]);
      this.logger?.warn(
        { err: error, event: "discord_voice_chat_start_failed", guildId },
        "Failed to start Discord voice chat",
      );
      await interaction.editReply(
        createTextContainerMessage(
          "VC会話を開始できませんでした。設定とASR・TTSサーバーを確認してください。",
          "danger",
        ),
      );
    }
  }

  async stop(): Promise<void> {
    const activeSessions = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(
      activeSessions.map(({ conversation, session }) =>
        Promise.all([session.stop(), conversation.stop()]),
      ),
    );
  }

  private async leave(interaction: VoiceChatCommandInteraction, guildId: string): Promise<void> {
    const active = this.sessions.get(guildId);
    if (!active) {
      await interaction.reply(
        createEphemeralTextContainerMessage("VC会話セッションはありません。", "warning"),
      );
      return;
    }
    if (active.userId !== interaction.user.id) {
      await interaction.reply(
        createEphemeralTextContainerMessage("開始したユーザーだけが終了できます。", "danger"),
      );
      return;
    }

    this.sessions.delete(guildId);
    await Promise.all([active.session.stop(), active.conversation.stop()]);
    this.logger?.info(
      { event: "discord_voice_chat_stopped", guildId, userId: active.userId },
      "Stopped the voice conversation",
    );
    await interaction.reply(createEphemeralTextContainerMessage("VCから退出しました。", "success"));
    await this.sendAnnouncement(
      interaction.channel,
      "VCから退出しました",
      `<#${active.voiceChannelId}> から${this.characterName}が退出しました。\n終了した人: <@${interaction.user.id}>`,
      "neutral",
      guildId,
    );
  }

  private async stopConversationSafely(
    conversation: VoiceChatConversation | undefined,
    guildId: string,
  ): Promise<void> {
    if (!conversation) return;
    try {
      await conversation.stop();
    } catch (stopError) {
      this.logger?.warn(
        { err: stopError, event: "discord_voice_chat_cleanup_failed", guildId },
        "Failed to clean up the voice conversation after an ASR failure",
      );
    }
  }

  private async sendAnnouncement(
    channel: unknown,
    title: string,
    description: string,
    tone: DiscordMessageTone,
    guildId: string,
  ): Promise<void> {
    if (!isSendableChannel(channel)) return;
    try {
      await channel.send(createTextContainerMessage(`${title}\n${description}`, tone));
    } catch (error) {
      this.logger?.warn(
        { err: error, event: "discord_voice_chat_announcement_failed", guildId },
        "Failed to send a voice chat announcement",
      );
    }
  }
}
