import type { Logger } from "pino";

import { SlackDigestDelivery } from "@modules/slack-digest/application/slack-digest-delivery";
import type { ResolvedSlackDigestConfig } from "@modules/slack-digest/application/slack-digest-config";
import { FileSlackDigestSpool } from "@modules/slack-digest/infrastructure/file-slack-digest-spool";
import type { DiscordOperatingStatus } from "./discord-operating-lifecycle";

export interface SlackDigestRuntimeDependencies {
  readonly slackDigestConfig: ResolvedSlackDigestConfig | undefined;
  readonly ownerUserId: string | undefined;
  readonly operatingStatus: Pick<DiscordOperatingStatus, "isActive">;
  readonly promptEvent: ConstructorParameters<typeof SlackDigestDelivery>[0]["promptEvent"];
  readonly logger: Logger;
}

export function createSlackDigestRuntime(
  dependencies: SlackDigestRuntimeDependencies,
): SlackDigestDelivery | undefined {
  const { slackDigestConfig, ownerUserId, operatingStatus, promptEvent, logger } = dependencies;
  if (slackDigestConfig && !ownerUserId) {
    logger.warn(
      { event: "slack_digest_owner_missing" },
      "Slack digest delivery is disabled because no owner Discord user is configured",
    );
  }
  return slackDigestConfig && ownerUserId
    ? new SlackDigestDelivery({
        spool: new FileSlackDigestSpool(slackDigestConfig.inboxDir),
        operatingState: operatingStatus,
        ownerUserId,
        promptEvent,
        logger,
      })
    : undefined;
}
