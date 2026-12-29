import { Elysia } from "elysia";

import type { LocationStore } from "../../ports";
import { webUiErrorResponse } from "../errors";
import {
  LatestLocationResponseSchema,
  LocationFixInputSchema,
  LocationFixSchema,
  LocationTrailResponseSchema,
  WebUiErrorResponseMap,
} from "../schemas";

export function createLocationRoutes(dependencies: { readonly location?: LocationStore }) {
  return new Elysia({ name: "klein-webui-location", prefix: "/api" })
    .get(
      "/location/latest",
      { response: { 200: LatestLocationResponseSchema, ...WebUiErrorResponseMap } },
      async () =>
        new Response(
          JSON.stringify(dependencies.location ? await dependencies.location.latest() : null),
          { headers: { "content-type": "application/json" } },
        ),
    )
    .get(
      "/location/trail",
      { response: { 200: LocationTrailResponseSchema, ...WebUiErrorResponseMap } },
      async () =>
        new Response(
          JSON.stringify(dependencies.location ? [...(await dependencies.location.recent())] : []),
          { headers: { "content-type": "application/json" } },
        ),
    )
    .post(
      "/location/fixes",
      {
        body: LocationFixInputSchema,
        response: { 201: LocationFixSchema, ...WebUiErrorResponseMap },
      },
      async ({ body, status }) => {
        if (!dependencies.location) {
          return status(
            405,
            webUiErrorResponse(405, "method_not_allowed", "Location sharing is disabled"),
          );
        }
        return status(201, await dependencies.location.record(body));
      },
    );
}
