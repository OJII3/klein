interface FeatureEnabledConfig {
  readonly enabled: boolean;
}

/**
 * Why: disabled features must stay absent from the runtime instead of present with a false flag,
 * so each feature's resolved `enabled` is read once and its dependency is built only when enabled.
 */
export function whenEnabled<TConfig extends FeatureEnabledConfig, TValue>(
  config: TConfig | undefined,
  create: (config: TConfig) => TValue,
): TValue | undefined {
  return config?.enabled === true ? create(config) : undefined;
}

/**
 * Why: optional fields are spread into composition objects only when present, so an absent
 * dependency's key is omitted rather than carried as `undefined`.
 */
export function pickDefined<T extends Record<string, unknown>>(fields: T): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) Object.assign(result, { [key]: value });
  }
  return result;
}
