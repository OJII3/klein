interface FeatureEnabledConfig {
  readonly enabled: boolean;
}

export function whenEnabled<TConfig extends FeatureEnabledConfig, TValue>(
  config: TConfig | undefined,
  create: (config: TConfig) => TValue,
): TValue | undefined {
  return config?.enabled === true ? create(config) : undefined;
}

export function pickDefined<T extends Record<string, unknown>>(fields: T): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) Object.assign(result, { [key]: value });
  }
  return result;
}
