import { Client, Events, GatewayIntentBits, Partials, type ClientOptions } from "discord.js";
import type { Logger } from "pino";

import { DiscordMessageIngest } from "@modules/channel-access/application/discord-message-ingest";
import { DiscordReactionIngest } from "@modules/channel-access/application/discord-reaction-ingest";
import type { DiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordChoiceRequest } from "@modules/discord/domain/discord-choice";
import type {
  DiscordChannelHistoryMessage,
  DiscordChannelHistoryPageRequest,
  DiscordMessage,
  DiscordMessageLocator,
} from "@shared/kernel/discord-message";
import {
  DiscordOperatingState,
  type DiscordOperatingMode,
} from "@modules/discord/domain/discord-operating-state";
import type { DiscordUserProfile } from "@modules/discord/domain/discord-user-profile";
import type {
  AuthRequestDraft,
  AuthRequestLifecycle,
  AuthRequestOutcome,
} from "@modules/auth-requests/ports/auth-request-service";
import type {
  SecretRequestDraft,
  SecretRequestLifecycle,
  SecretRequestOutcome,
} from "@modules/secrets/ports/secret-request-service";
import type { PendingDiscordChannelLinkRequest } from "@modules/channel-access/domain/discord-channel-link-request";
import type { PendingDiscordDmAccessRequest } from "@modules/channel-access/domain/discord-dm-access-request";
import type {
  DiscordChannelLocation,
  DiscordMessageRequester,
} from "@modules/discord/ports/discord-channel-api";
import type { DiscordAccessRequestStore } from "@modules/channel-access/ports/discord-access-request-store";
import type { DiscordAccessRuleStore } from "@modules/channel-access/ports/discord-access-rule-store";
import type { DiscordApprovalRequestStore } from "@modules/channel-access/ports/discord-approval-request-store";
import type { DiscordChannelLinkStore } from "@modules/channel-access/ports/discord-channel-link-store";
import type { DiscordChannelRuleStore } from "@modules/channel-access/ports/discord-channel-rule-store";
import type { DiscordDmAccessStore } from "@modules/channel-access/ports/discord-dm-access-store";
import type {
  DiscordGateway,
  DiscordMessageHandler,
  DiscordReactionHandler,
} from "@modules/discord/ports/discord-gateway";
import {
  DiscordJsApprovalRequesters,
  type DiscordJsApprovalRequestersOptions,
} from "./discord-js-approval-requesters";
import { DiscordJsChannelApi } from "./discord-js-channel-api";
import type {
  DiscordServiceClient,
  DiscordServiceInteraction,
  DiscordServiceMessage,
  DiscordServiceReadyClient,
  DiscordServiceReaction,
  DiscordServiceUser,
} from "./discord-js-client-types";
import { DiscordJsInteractionHandler } from "./discord-js-interaction-handler";
import { DiscordJsMessageAdapter } from "./discord-js-message-adapter";
import { DiscordJsUserProfileReader } from "./discord-js-user-profile-reader";
import { DiscordChoiceRequester } from "./access/discord-choice-requester";
import {
  DiscordVoiceChatController,
  type DiscordVoiceChatControllerOptions,
} from "./voice/discord-voice-chat-controller";
import type { DiscordDmAccessRequest } from "./access/discord-dm-access-requester";

export type {
  DiscordServiceButtonInteraction,
  DiscordServiceChannel,
  DiscordServiceClient,
  DiscordServiceDirectMessageChannel,
  DiscordServiceInteraction,
  DiscordServiceMessage,
  DiscordServiceMessageChannel,
  DiscordServiceMessagePageOptions,
  DiscordServiceReaction,
  DiscordServiceReactionMessage,
  DiscordServiceResolvedReaction,
  DiscordServiceResolvedReactionMessage,
  DiscordServiceResolvedUser,
  DiscordServiceReadyClient,
  DiscordServiceSendableUser,
  DiscordServiceTextChannel,
  DiscordServiceUser,
} from "./discord-js-client-types";

export interface DiscordJsServiceOptions {
  readonly token: string;
  readonly accessPolicy: DiscordAccessPolicy;
  readonly logger?: Logger;
  readonly operatingState?: DiscordOperatingState;
  readonly voiceChat?: DiscordVoiceChatControllerOptions;
  readonly channelRuleStore?: DiscordChannelRuleStore;
  readonly accessRuleStore?: DiscordAccessRuleStore;
  readonly ownerUserId?: string;
  readonly accessRequestStore?: DiscordAccessRequestStore;
  readonly enableReactions?: boolean;
  readonly createClient?: (clientOptions: ClientOptions) => DiscordServiceClient;
  readonly channelLinkStore?: DiscordChannelLinkStore;
  readonly channelLinkRequestStore?: Pick<
    DiscordApprovalRequestStore<PendingDiscordChannelLinkRequest>,
    "list" | "save" | "remove"
  >;
  readonly dmAccessStore?: Pick<DiscordDmAccessStore, "get" | "set">;
  readonly dmAccessRequestStore?: Pick<
    DiscordApprovalRequestStore<PendingDiscordDmAccessRequest>,
    "list" | "save" | "remove"
  >;
  readonly secrets?: SecretRequestLifecycle;
  readonly authRequests?: AuthRequestLifecycle;
}

export class DiscordJsService implements DiscordGateway {
  private readonly token: string;
  private readonly client: DiscordServiceClient;
  private readonly logger?: Logger;
  private readonly operatingState: DiscordOperatingState;
  private readonly voiceChatController?: DiscordVoiceChatController;
  private readonly interactionHandler: DiscordJsInteractionHandler;
  private readonly messageAdapter: DiscordJsMessageAdapter;
  private readonly messageIngest: DiscordMessageIngest;
  private readonly reactionIngest: DiscordReactionIngest;
  private readonly channelApi: DiscordJsChannelApi;
  private readonly userProfileReader: DiscordJsUserProfileReader;
  private readonly approvalRequesters: DiscordJsApprovalRequesters;
  private readonly choiceRequester: DiscordChoiceRequester;
  private readonly pendingTasks = new Set<Promise<void>>();
  private onMessage?: DiscordMessageHandler;
  private onReaction?: DiscordReactionHandler;
  private messageListener?: (message: DiscordServiceMessage) => void;
  private reactionListener?: (reaction: DiscordServiceReaction, user: DiscordServiceUser) => void;
  private interactionListener?: (interaction: DiscordServiceInteraction) => void;
  private acceptingMessages = false;

  get selfUserId(): string | undefined {
    return this.client.user?.id;
  }

  constructor(options: DiscordJsServiceOptions) {
    const {
      token,
      accessPolicy,
      voiceChat,
      channelRuleStore,
      accessRuleStore,
      ownerUserId,
      accessRequestStore,
    } = options;
    this.token = token;
    this.operatingState = options.operatingState ?? new DiscordOperatingState();
    this.logger = options.logger?.child({ component: "discord-service" });
    this.messageAdapter = new DiscordJsMessageAdapter(this.logger);
    this.voiceChatController = voiceChat
      ? new DiscordVoiceChatController(accessPolicy, options.logger, voiceChat)
      : undefined;
    const enableReactions = options.enableReactions === true;
    const clientOptions: ClientOptions = {
      intents: [
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        ...(enableReactions
          ? [GatewayIntentBits.DirectMessageReactions, GatewayIntentBits.GuildMessageReactions]
          : []),
        ...(this.voiceChatController ? [GatewayIntentBits.GuildVoiceStates] : []),
      ],
      partials: [
        Partials.Channel,
        ...(enableReactions ? [Partials.Message, Partials.Reaction, Partials.User] : []),
      ],
    };
    this.client = options.createClient?.(clientOptions) ?? new Client(clientOptions);
    this.choiceRequester = new DiscordChoiceRequester(
      this.client,
      accessPolicy,
      (message) => this.onMessage?.(message) ?? Promise.resolve(),
      this.logger,
    );
    this.channelApi = new DiscordJsChannelApi({
      client: this.client,
      accessPolicy,
      messageAdapter: this.messageAdapter,
      choiceRequester: this.choiceRequester,
      logger: this.logger,
    });
    this.userProfileReader = new DiscordJsUserProfileReader({
      client: this.client,
      logger: this.logger,
    });
    const approvalOptions: DiscordJsApprovalRequestersOptions = {
      client: this.client,
      logger: this.logger,
      ownerUserId,
      accessRuleStore,
      accessRequestStore,
      channelLinkStore: options.channelLinkStore,
      channelLinkRequestStore: options.channelLinkRequestStore,
      dmAccessStore: options.dmAccessStore,
      dmAccessRequestStore: options.dmAccessRequestStore,
      secrets: options.secrets,
      authRequests: options.authRequests,
    };
    this.approvalRequesters = new DiscordJsApprovalRequesters(approvalOptions);
    this.interactionHandler = new DiscordJsInteractionHandler({
      accessPolicy,
      setOperatingMode: (mode) => this.setOperatingMode(mode),
      voiceChatController: this.voiceChatController,
      channelRuleStore,
      accessRuleStore,
      channelLink: this.approvalRequesters.channelLink,
      secretRequester: this.approvalRequesters.secret,
      channelAccess: this.approvalRequesters.channelAccess,
      ownerUserId,
    });
    this.messageIngest = new DiscordMessageIngest({
      accessPolicy,
      reader: this.messageAdapter,
      selfUserId: () => this.client.user?.id,
      canAccept: () => this.canAcceptMessages(),
      onMessage: async (message) => {
        await this.onMessage?.(message);
      },
      requestAccess: async (request) => {
        await this.approvalRequesters.channelAccess?.request(request);
      },
    });
    this.reactionIngest = new DiscordReactionIngest({
      accessPolicy,
      selfUserId: () => this.client.user?.id,
      canAccept: () => this.canAcceptMessages(),
      onReaction: async (event) => {
        await this.onReaction?.(event);
      },
    });
  }

  async start(
    onMessage: DiscordMessageHandler,
    onReaction?: DiscordReactionHandler,
  ): Promise<void> {
    this.onMessage = onMessage;
    this.onReaction = onReaction;
    this.acceptingMessages = true;
    this.client.once(Events.ClientReady, (readyClient) => {
      this.applyOperatingModePresence();
      this.logger?.info(
        {
          event: "discord_client_ready",
          userId: readyClient.user.id,
        },
        "Discord client is ready",
      );
      this.trackPending(this.synchronizeCommandsSafely(readyClient));
    });
    this.messageListener = (message) => {
      this.trackPending(
        this.handleMessage(message).catch((error: unknown) => {
          this.logger?.error(
            { err: error, event: "discord_message_handler_failed" },
            "Failed to handle Discord message",
          );
        }),
      );
    };
    this.client.on(Events.MessageCreate, this.messageListener);
    if (onReaction) {
      this.reactionListener = (reaction, user) => {
        this.trackPending(
          this.handleReactionAdd(reaction, user).catch((error: unknown) => {
            this.logger?.error(
              { err: error, event: "discord_reaction_handler_failed" },
              "Failed to handle Discord message reaction",
            );
          }),
        );
      };
      this.client.on(Events.MessageReactionAdd, this.reactionListener);
    }
    this.interactionListener = (interaction) => {
      this.trackPending(
        this.handleInteraction(interaction).catch((error: unknown) => {
          this.logger?.error(
            { err: error, event: "discord_interaction_handler_failed" },
            "Failed to handle Discord interaction",
          );
        }),
      );
    };
    this.client.on(Events.InteractionCreate, this.interactionListener);
    await this.client.login(this.token);
  }

  getChannelLocation(channelId: string): Promise<DiscordChannelLocation> {
    return this.channelApi.getChannelLocation(channelId);
  }

  getOrCreateDirectMessageChannel(userId: string): Promise<string | undefined> {
    return this.channelApi.getOrCreateDirectMessageChannel(userId);
  }

  sendTyping(channelId: string): Promise<void> {
    return this.channelApi.sendTyping(channelId);
  }

  sendMessage(channelId: string, content: string): Promise<readonly string[]> {
    return this.channelApi.sendMessage(channelId, content);
  }

  sendChoices(channelId: string, request: DiscordChoiceRequest): Promise<string> {
    return this.channelApi.sendChoices(channelId, request);
  }

  sendAudio(channelId: string, audio: Uint8Array, filename: string): Promise<void> {
    return this.channelApi.sendAudio(channelId, audio, filename);
  }

  sendImage(
    channelId: string,
    image: Uint8Array,
    filename: string,
    caption?: string,
  ): Promise<readonly string[]> {
    return this.channelApi.sendImage(channelId, image, filename, caption);
  }

  readMessage(
    locator: DiscordMessageLocator,
    requester?: DiscordMessageRequester,
  ): Promise<DiscordMessage> {
    return this.channelApi.readMessage(locator, requester);
  }

  readMessages(
    request: DiscordChannelHistoryPageRequest,
    requester?: DiscordMessageRequester,
  ): Promise<readonly DiscordChannelHistoryMessage[]> {
    return this.channelApi.readMessages(request, requester);
  }

  readUserProfile(userId: string, guildId?: string): Promise<DiscordUserProfile | undefined> {
    return this.userProfileReader.readUserProfile(userId, guildId);
  }

  requestSecret(draft: SecretRequestDraft): Promise<SecretRequestOutcome> {
    return this.approvalRequesters.requestSecret(draft);
  }

  requestAuth(draft: AuthRequestDraft): Promise<AuthRequestOutcome> {
    return this.approvalRequesters.requestAuth(draft);
  }

  requestDmAccess(request: DiscordDmAccessRequest): Promise<unknown> {
    return this.approvalRequesters.requestDmAccess(request);
  }

  reconcileApprovals(): Promise<void> {
    return this.approvalRequesters.reconcileApprovals();
  }

  async flush(): Promise<void> {
    while (this.pendingTasks.size > 0) {
      await Promise.all(this.pendingTasks);
    }
  }

  setActivity(name: string): void {
    if (!this.client.user) {
      throw new Error("Discord client is not ready");
    }

    this.client.user.setActivity(name);
  }

  setOperatingMode(mode: DiscordOperatingMode): void {
    this.operatingState.setMode(mode);
    this.applyOperatingModePresence();
    this.logger?.info(
      { event: "discord_operating_mode_changed", mode },
      "Changed Discord operating mode",
    );
  }

  listGuildNames(): ReadonlyMap<string, string> {
    const names = new Map<string, string>();
    for (const [guildId, guild] of this.client.guilds.cache) {
      if (guild.name) names.set(guildId, guild.name);
    }
    return names;
  }

  stopAccepting(): void {
    this.acceptingMessages = false;

    if (this.messageListener) {
      this.client.off(Events.MessageCreate, this.messageListener);
      this.messageListener = undefined;
    }

    if (this.reactionListener) {
      this.client.off(Events.MessageReactionAdd, this.reactionListener);
      this.reactionListener = undefined;
    }

    if (this.interactionListener) {
      this.client.off(Events.InteractionCreate, this.interactionListener);
      this.interactionListener = undefined;
    }
  }

  async stop(): Promise<void> {
    this.onMessage = undefined;
    this.onReaction = undefined;
    this.stopAccepting();
    this.choiceRequester.clear();
    this.channelApi.clearChannels();
    await this.voiceChatController?.stop();
    await this.client.destroy();
  }

  private async handleMessage(message: DiscordServiceMessage): Promise<void> {
    if (!this.channelApi.rememberChannel(message.channelId, message.channel)) return;
    await this.messageIngest.handle(message);
  }

  private async handleReactionAdd(
    reaction: DiscordServiceReaction,
    user: DiscordServiceUser,
  ): Promise<void> {
    if (!this.canAcceptMessages() || !this.onReaction) return;

    const resolvedReaction = reaction.partial ? await reaction.fetch() : reaction;
    const resolvedMessage = resolvedReaction.message.partial
      ? await resolvedReaction.message.fetch()
      : resolvedReaction.message;
    const resolvedUser = user.partial ? await user.fetch() : user;

    if (!this.canAcceptMessages()) return;

    const channel = resolvedMessage.channel;
    const thread = channel?.isThread?.() ? channel : undefined;
    const channelName =
      channel && "name" in channel && typeof channel.name === "string" && channel.name
        ? channel.name
        : undefined;

    await this.reactionIngest.handle({
      message: {
        id: resolvedMessage.id,
        channelId: resolvedMessage.channelId,
        ...(resolvedMessage.guildId ? { guildId: resolvedMessage.guildId } : {}),
        ...(typeof resolvedMessage.content === "string" && resolvedMessage.content.length > 0
          ? { content: resolvedMessage.content }
          : {}),
        ...(resolvedMessage.author?.id ? { authorId: resolvedMessage.author.id } : {}),
        ...(channel
          ? {
              channel: {
                ...(channel.id ? { id: channel.id } : {}),
                ...(channelName ? { name: channelName } : {}),
                ...(channel.parentId ? { parentId: channel.parentId } : {}),
                isThread: thread !== undefined,
              },
            }
          : {}),
      },
      emojiName: resolvedReaction.emoji.name,
      emojiIdentifier: resolvedReaction.emoji.identifier,
      userId: resolvedUser.id,
      userIsBot: resolvedUser.bot,
    });
  }

  private canAcceptMessages(): boolean {
    return this.acceptingMessages && this.operatingState.isActive();
  }

  private applyOperatingModePresence(): void {
    if (!this.client.user) return;

    this.client.user.setStatus(this.operatingState.isActive() ? "online" : "idle");
  }

  private trackPending(task: Promise<void>): void {
    const tracked = task.finally(() => {
      this.pendingTasks.delete(tracked);
    });
    this.pendingTasks.add(tracked);
  }

  private async synchronizeCommandsSafely(readyClient: DiscordServiceReadyClient): Promise<void> {
    try {
      await this.synchronizeCommands(readyClient);
      this.logger?.info(
        { event: "discord_commands_synchronized" },
        "Synchronized Discord commands",
      );
    } catch (error) {
      this.logger?.error(
        { err: error, event: "discord_commands_synchronization_failed" },
        "Failed to synchronize Discord commands",
      );
    }
  }

  private async synchronizeCommands(readyClient: DiscordServiceReadyClient): Promise<void> {
    await readyClient.application.commands.set([...this.interactionHandler.commands]);
  }

  private async handleInteraction(interaction: DiscordServiceInteraction): Promise<void> {
    if (await this.approvalRequesters.handleButton(interaction, this.choiceRequester)) {
      return;
    }
    await this.interactionHandler.handle(interaction);
  }
}
