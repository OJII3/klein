import { Type } from "typebox";

import type { PendingDiscordDmAccessRequest } from "../domain/discord-dm-access-request";
import { FileDiscordApprovalRequestStore } from "./file-discord-approval-request-store";

const DiscordIdSchema = Type.String({ minLength: 1 });

const PendingDiscordDmAccessRequestSchema = Type.Object(
  {
    requestId: Type.String({ minLength: 1 }),
    channelId: DiscordIdSchema,
    pendingChannelId: DiscordIdSchema,
    requesterUserId: DiscordIdSchema,
    displayName: Type.Optional(Type.String({ minLength: 1 })),
    pendingMessageId: Type.Optional(Type.String({ minLength: 1 })),
    ownerMessageId: Type.Optional(Type.String({ minLength: 1 })),
    expiresAt: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);

export class FileDiscordDmAccessRequestStore extends FileDiscordApprovalRequestStore<PendingDiscordDmAccessRequest> {
  constructor(filePath: string) {
    super(filePath, PendingDiscordDmAccessRequestSchema, "Discord DM access requests");
  }
}
