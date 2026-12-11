export interface SlackDigestFeatureConfig {
  readonly enabled: boolean;
  readonly inboxDir?: string;
}

export interface ResolvedSlackDigestConfig {
  readonly inboxDir: string;
}

export function resolveSlackDigestConfig(
  config: SlackDigestFeatureConfig | undefined,
): ResolvedSlackDigestConfig | undefined {
  if (!config?.enabled) return undefined;
  if (config.inboxDir === undefined || config.inboxDir.length === 0) {
    throw new Error(
      "features.slackDigest.enabled requires features.slackDigest.inboxDir to point at the slack-watch digest outbox.",
    );
  }
  return { inboxDir: config.inboxDir };
}
