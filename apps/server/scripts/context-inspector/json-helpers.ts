import { parseJson } from "@shared/kernel/type-guards";

export function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

export function cloneJsonPayload(value: unknown): unknown {
  return parseJson(
    JSON.stringify(value, (_key, nested: unknown) => {
      if (typeof AbortSignal !== "undefined" && nested instanceof AbortSignal) {
        return undefined;
      }
      return nested;
    }),
  );
}
