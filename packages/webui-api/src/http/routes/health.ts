import { Elysia } from "elysia";

import { HealthResponseSchema, MetaResponseSchema, WebUiErrorResponseMap } from "../schemas";

export function createHealthRoutes(dependencies: { readonly displayName: string }) {
  return new Elysia({ name: "klein-webui-health", prefix: "/api" })
    .get("/health", { response: { 200: HealthResponseSchema, ...WebUiErrorResponseMap } }, () => ({
      ok: true,
    }))
    .get("/meta", { response: { 200: MetaResponseSchema, ...WebUiErrorResponseMap } }, () => ({
      displayName: dependencies.displayName,
    }));
}
