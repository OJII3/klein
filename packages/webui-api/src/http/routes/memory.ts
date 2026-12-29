import { Elysia } from "elysia";

import type {
  MemoryScopeReader,
  SharedMemoryEditor,
  UserMemoryEditor,
  UserMemoryReader,
} from "../../ports";
import { webUiErrorResponse } from "../errors";
import {
  DeletedResponseSchema,
  MemoryGuildDeleteBodySchema,
  MemoryGuildFileBodySchema,
  MemoryGuildParamsSchema,
  MemoryScopesResponseSchema,
  MemoryUserParamsSchema,
  SavedResponseSchema,
  SharedMemoryGuildSchema,
  UserMemoryResponseSchema,
  WebUiErrorResponseMap,
} from "../schemas";

export interface MemoryRoutesDependencies {
  readonly memory?: MemoryScopeReader;
  readonly memoryEditor?: SharedMemoryEditor;
  readonly userMemory?: UserMemoryReader;
  readonly userMemoryEditor?: UserMemoryEditor;
}

const guildParams = { params: MemoryGuildParamsSchema } as const;
const userParams = { params: MemoryUserParamsSchema } as const;

export function createMemoryRoutes(dependencies: MemoryRoutesDependencies) {
  return new Elysia({ name: "klein-webui-memory", prefix: "/api" })
    .get(
      "/memory",
      { response: { 200: MemoryScopesResponseSchema, ...WebUiErrorResponseMap } },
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
    )
    .get(
      "/memory/user/:userId",
      { ...userParams, response: { 200: UserMemoryResponseSchema, ...WebUiErrorResponseMap } },
      async ({ params, status }) => {
        if (!dependencies.userMemory) {
          return status(404, webUiErrorResponse(404, "not_found", "User memory is disabled"));
        }
        const memory = await dependencies.userMemory.read(params.userId);
        if (!memory) {
          return status(404, webUiErrorResponse(404, "not_found", "User memory not found"));
        }
        return { memory };
      },
    )
    .delete(
      "/memory/user/:userId",
      { ...userParams, response: { 200: DeletedResponseSchema, ...WebUiErrorResponseMap } },
      async ({ params, status }) => {
        if (!dependencies.userMemory) {
          return status(404, webUiErrorResponse(404, "not_found", "User memory is disabled"));
        }
        if (!dependencies.userMemoryEditor) {
          return status(
            405,
            webUiErrorResponse(405, "method_not_allowed", "User memory editing is disabled"),
          );
        }
        const deleted = await dependencies.userMemoryEditor.delete(params.userId);
        if (!deleted) {
          return status(404, webUiErrorResponse(404, "not_found", "User memory not found"));
        }
        return { deleted: true };
      },
    )
    .get(
      "/memory/guild/:guildId",
      { ...guildParams, response: { 200: SharedMemoryGuildSchema, ...WebUiErrorResponseMap } },
      async ({ params, status }) => {
        if (!dependencies.memory) {
          return status(404, webUiErrorResponse(404, "not_found", "Memory is disabled"));
        }
        return dependencies.memory.readGuild(params.guildId);
      },
    )
    .put(
      "/memory/guild/:guildId/file",
      {
        body: MemoryGuildFileBodySchema,
        ...guildParams,
        response: { 200: SavedResponseSchema, ...WebUiErrorResponseMap },
      },
      async ({ body, params, status }) => {
        if (!dependencies.memoryEditor) {
          return status(
            405,
            webUiErrorResponse(405, "method_not_allowed", "Memory editing is disabled"),
          );
        }
        await dependencies.memoryEditor.writeFile(params.guildId, body.scope, body.content);
        return { saved: true };
      },
    )
    .delete(
      "/memory/guild/:guildId/file",
      {
        body: MemoryGuildDeleteBodySchema,
        ...guildParams,
        response: { 200: DeletedResponseSchema, ...WebUiErrorResponseMap },
      },
      async ({ body, params, status }) => {
        if (!dependencies.memoryEditor) {
          return status(
            405,
            webUiErrorResponse(405, "method_not_allowed", "Memory editing is disabled"),
          );
        }
        await dependencies.memoryEditor.deleteFile(params.guildId, body.scope);
        return { deleted: true };
      },
    );
}
