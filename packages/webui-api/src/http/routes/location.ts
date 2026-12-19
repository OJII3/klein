import { Elysia } from "elysia";

import type { LocationStore } from "../../ports";
import { WebUiMethodNotAllowedError } from "../errors";
import {
  ErrorBodySchema,
  LatestLocationResponseSchema,
  LocationFixInputSchema,
  LocationFixSchema,
  LocationTrailResponseSchema,
} from "../schemas";

export function createLocationRoutes(dependencies: { readonly location?: LocationStore }) {
  return new Elysia({ name: "klein-webui-location", prefix: "/api" })
    .get(
      "/location/latest",
      async () =>
        new Response(
          JSON.stringify(dependencies.location ? await dependencies.location.latest() : null),
          { headers: { "content-type": "application/json" } },
        ),
      { response: { 200: LatestLocationResponseSchema, 401: ErrorBodySchema } },
    )
    .get(
      "/location/trail",
      async () =>
        new Response(
          JSON.stringify(dependencies.location ? [...(await dependencies.location.recent())] : []),
          { headers: { "content-type": "application/json" } },
        ),
      { response: { 200: LocationTrailResponseSchema, 401: ErrorBodySchema } },
    )
    .post(
      "/location/fixes",
      async ({ body, set }) => {
        if (!dependencies.location) {
          throw new WebUiMethodNotAllowedError("Location sharing is disabled");
        }
        set.status = 201;
        return dependencies.location.record(body);
      },
      {
        body: LocationFixInputSchema,
        response: {
          201: LocationFixSchema,
          400: ErrorBodySchema,
          401: ErrorBodySchema,
          405: ErrorBodySchema,
        },
      },
    );
}
