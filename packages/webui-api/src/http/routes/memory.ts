import { Elysia } from "elysia";

import type {
  MemoryScopeReader,
  SharedMemoryEditor,
  UserMemoryEditor,
  UserMemoryReader,
} from "../../ports";
import { WebUiMethodNotAllowedError, WebUiNotFoundError } from "../errors";
import {
  DeletedResponseSchema,
  ErrorResponseSchema,
  MemoryGuildDeleteBodySchema,
  MemoryGuildFileBodySchema,
  MemoryGuildParamsSchema,
  MemoryScopesResponseSchema,
  MemoryUserParamsSchema,
  SavedResponseSchema,
  SharedMemoryGuildSchema,
  UserMemoryResponseSchema,
} from "../schemas";

export interface MemoryRoutesDependencies {
  readonly memory?: MemoryScopeReader;
  readonly memoryEditor?: SharedMemoryEditor;
  readonly userMemory?: UserMemoryReader;
  readonly userMemoryEditor?: UserMemoryEditor;
}

const guildParams = { params: MemoryGuildParamsSchema } as const;
const userParams = { params: MemoryUserParamsSchema } as const;
const errorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  404: ErrorResponseSchema,
  405: ErrorResponseSchema,
  422: ErrorResponseSchema,
} as const;

export function createMemoryRoutes(dependencies: MemoryRoutesDependencies) {
  return new Elysia({ name: "klein-webui-memory", prefix: "/api" })
    .get(
      "/memory",
      async () => {
        const items = dependencies.memory ? await dependencies.memory.listScopes() : [];
        const users = dependencies.userMemory ? await dependencies.userMemory.list() : [];
        return {
          enabled: dependencies.memory !== undefined,
          items,
          userMemoryEnabled: dependencies.userMemory !== undefined,
          users,
        };
      },
      { response: { 200: MemoryScopesResponseSchema, 401: ErrorResponseSchema } },
    )
    .get(
      "/memory/user/:userId",
      async ({ params }) => {
        if (!dependencies.userMemory) throw new WebUiNotFoundError("User memory is disabled");
        const memory = await dependencies.userMemory.read(params.userId);
        if (!memory) throw new WebUiNotFoundError("User memory not found");
        return { memory };
      },
      { ...userParams, response: { 200: UserMemoryResponseSchema, ...errorResponses } },
    )
    .delete(
      "/memory/user/:userId",
      async ({ params }) => {
        if (!dependencies.userMemory) throw new WebUiNotFoundError("User memory is disabled");
        if (!dependencies.userMemoryEditor) {
          throw new WebUiMethodNotAllowedError("User memory editing is disabled");
        }
        const deleted = await dependencies.userMemoryEditor.delete(params.userId);
        if (!deleted) throw new WebUiNotFoundError("User memory not found");
        return { deleted: true };
      },
      { ...userParams, response: { 200: DeletedResponseSchema, ...errorResponses } },
    )
    .get(
      "/memory/guild/:guildId",
      async ({ params }) => {
        if (!dependencies.memory) throw new WebUiNotFoundError("Memory is disabled");
        return dependencies.memory.readGuild(params.guildId);
      },
      { ...guildParams, response: { 200: SharedMemoryGuildSchema, ...errorResponses } },
    )
    .put(
      "/memory/guild/:guildId/file",
      async ({ body, params }) => {
        if (!dependencies.memoryEditor) {
          throw new WebUiMethodNotAllowedError("Memory editing is disabled");
        }
        await dependencies.memoryEditor.writeFile(params.guildId, body.scope, body.content);
        return { saved: true };
      },
      {
        body: MemoryGuildFileBodySchema,
        ...guildParams,
        response: { 200: SavedResponseSchema, ...errorResponses },
      },
    )
    .delete(
      "/memory/guild/:guildId/file",
      async ({ body, params }) => {
        if (!dependencies.memoryEditor) {
          throw new WebUiMethodNotAllowedError("Memory editing is disabled");
        }
        await dependencies.memoryEditor.deleteFile(params.guildId, body.scope);
        return { deleted: true };
      },
      {
        body: MemoryGuildDeleteBodySchema,
        ...guildParams,
        response: { 200: DeletedResponseSchema, ...errorResponses },
      },
    );
}
