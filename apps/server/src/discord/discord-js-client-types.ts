import {
  Events,
  type ActivityType,
  type ApplicationCommandDataResolvable,
  type AttachmentBuilder,
} from "discord.js";

import type { DiscordContainerMessage } from "./discord-component-message";
import type {
  DiscordChannelAccessButtonInteraction,
  DiscordChannelAccessClient,
} from "./access/discord-channel-access-request";
import type {
  DiscordChoiceButtonInteraction,
  DiscordChoiceClient,
} from "./access/discord-choice-requester";
import type { DiscordDmAccessClient } from "./access/discord-dm-access-requester";
import type { DiscordHandlerInteraction } from "./discord-js-interaction-handler";
import type { DiscordAdapterMessage } from "./discord-js-message-adapter";
import type {
  DiscordServiceProfileGuild,
  DiscordServiceProfileUser,
} from "./discord-js-profile-mapping";

export interface SendableChannel {
  send(
    content: string | { readonly content?: string; readonly files: AttachmentBuilder[] },
  ): Promise<unknown>;
  sendTyping?(): Promise<void>;
}

export type DiscordServiceMessage = DiscordAdapterMessage;

export interface DiscordServiceTextChannel {
  readonly id: string;
  readonly name?: string | null;
  readonly guildId?: string | null;
  readonly parentId?: string | null;
  readonly messages?: { fetch(messageId: string): Promise<DiscordServiceMessage> };
  isThread(): boolean;
  isTextBased(): boolean;
}

export interface DiscordServiceMessageChannel extends DiscordServiceTextChannel {
  readonly messages: { fetch(messageId: string): Promise<DiscordServiceMessage> };
}

export interface DiscordServiceMessagePageOptions {
  readonly limit: number;
  readonly before?: string;
  readonly after?: string;
}

export interface DiscordServiceMessagePageChannel extends DiscordServiceTextChannel {
  readonly messages: {
    fetch(messageId: string): Promise<DiscordServiceMessage>;
    fetch(
      options: DiscordServiceMessagePageOptions,
    ): Promise<ReadonlyMap<string, DiscordServiceMessage>>;
  };
}

export interface DiscordServiceChannel {
  readonly id?: string;
  readonly name?: string | null;
  readonly guildId?: string | null;
  readonly parentId?: string | null;
  readonly messages?: { fetch(messageId: string): Promise<DiscordServiceMessage> };
  isThread?(): boolean;
  isTextBased(): boolean;
}

export interface DiscordServiceResolvedUser {
  readonly partial?: false;
  readonly id: string;
  readonly bot: boolean;
}

export type DiscordServiceUser =
  | DiscordServiceResolvedUser
  | { readonly partial: true; fetch(): Promise<DiscordServiceResolvedUser> };

export interface DiscordServiceResolvedReactionMessage {
  readonly partial?: false;
  readonly id: string;
  readonly channelId: string;
  readonly guildId: string | null;
  readonly content: string | null;
  readonly author: { readonly id: string } | null;
  readonly channel: {
    readonly id?: string;
    readonly name?: string | null;
    readonly parentId?: string | null;
    isThread?(): boolean;
  };
}

export type DiscordServiceReactionMessage =
  | DiscordServiceResolvedReactionMessage
  | { readonly partial: true; fetch(): Promise<DiscordServiceResolvedReactionMessage> };

export interface DiscordServiceResolvedReaction {
  readonly partial?: false;
  readonly emoji: { readonly name: string | null; readonly identifier: string };
  readonly message: DiscordServiceReactionMessage;
}

export type DiscordServiceReaction =
  | DiscordServiceResolvedReaction
  | { readonly partial: true; fetch(): Promise<DiscordServiceResolvedReaction> };

export type DiscordServiceButtonInteraction = DiscordChoiceButtonInteraction &
  DiscordChannelAccessButtonInteraction & {
    isButton?(): boolean;
    isChatInputCommand(): boolean;
    isModalSubmit(): boolean;
    deferUpdate(): Promise<unknown>;
    editReply(options: DiscordContainerMessage): Promise<unknown>;
  };

export type DiscordServiceInteraction = DiscordServiceButtonInteraction | DiscordHandlerInteraction;

export interface DiscordServiceReadyClient {
  readonly user: { readonly id: string };
  readonly application: {
    readonly commands: {
      set(commands: readonly ApplicationCommandDataResolvable[]): Promise<unknown>;
    };
  };
}

export type DiscordServiceSendableUser = DiscordServiceProfileUser & {
  send(payload: DiscordContainerMessage): Promise<{ readonly id: string }>;
};

export interface DiscordServiceDirectMessageChannel {
  readonly id: string;
  send(payload: unknown): Promise<unknown>;
}

export interface DiscordServiceActivity {
  readonly name: string;
  readonly type: ActivityType;
  readonly state?: string;
}

export interface DiscordServiceClient
  extends DiscordChoiceClient, DiscordChannelAccessClient, DiscordDmAccessClient {
  readonly user: {
    readonly id: string;
    setActivity(activity: DiscordServiceActivity): unknown;
    setStatus(status: "online" | "idle"): unknown;
  } | null;
  readonly channels: {
    fetch(id: string): Promise<DiscordServiceChannel | null>;
  };
  readonly guilds: {
    readonly cache: ReadonlyMap<string, { readonly name?: string }>;
    fetch(id: string): Promise<DiscordServiceProfileGuild>;
  };
  readonly users: {
    fetch(id: string, options?: { readonly force?: boolean }): Promise<DiscordServiceSendableUser>;
    createDM(id: string): Promise<DiscordServiceDirectMessageChannel>;
  };
  once(
    event: Events.ClientReady,
    listener: (readyClient: DiscordServiceReadyClient) => void,
  ): unknown;
  on(event: Events.MessageCreate, listener: (message: DiscordServiceMessage) => void): unknown;
  on(
    event: Events.MessageReactionAdd,
    listener: (reaction: DiscordServiceReaction, user: DiscordServiceUser) => void,
  ): unknown;
  on(
    event: Events.InteractionCreate,
    listener: (interaction: DiscordServiceInteraction) => void,
  ): unknown;
  off(event: Events.MessageCreate, listener: (message: DiscordServiceMessage) => void): unknown;
  off(
    event: Events.MessageReactionAdd,
    listener: (reaction: DiscordServiceReaction, user: DiscordServiceUser) => void,
  ): unknown;
  off(
    event: Events.InteractionCreate,
    listener: (interaction: DiscordServiceInteraction) => void,
  ): unknown;
  login(token: string): Promise<unknown>;
  destroy(): Promise<unknown>;
}
