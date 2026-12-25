import type { Api, Model } from "@earendil-works/pi-ai";

import { getModelProviderDescriptor } from "./model-provider-registry";

export function withOpenCodeSessionHeader(model: Model<Api>, sessionId: string): Model<Api> {
  const sessionHeader = getModelProviderDescriptor(model.provider).sessionHeader;
  if (sessionHeader === undefined) return model;

  return {
    ...model,
    headers: {
      ...model.headers,
      [sessionHeader]: sessionId,
    },
  };
}
