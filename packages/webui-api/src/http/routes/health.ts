import { Elysia } from "elysia";

import { ErrorBodySchema, HealthResponseSchema, MetaResponseSchema } from "../schemas";

export function createHealthRoutes(dependencies: { readonly displayName: string }) {
  return new Elysia({ name: "klein-webui-health", prefix: "/api" })
    .get("/health", () => ({ ok: true }), {
      response: { 200: HealthResponseSchema, 401: ErrorBodySchema },
    })
    .get("/meta", () => ({ displayName: dependencies.displayName }), {
      response: { 200: MetaResponseSchema, 401: ErrorBodySchema },
    });
}
