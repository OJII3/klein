import type { Logger } from "pino";

import { SlackConversationRunner } from "./slack-conversation-runner";
import { SlackAgent } from "@agents/slack/slack-agent";
import { SLACK_SURFACE_INSTRUCTIONS } from "@agents/slack/slack-prompt";
import { createSlackAgentTools } from "@agents/slack/slack-tools";
import { SlackThreadReplier } from "@modules/slack/application/slack-thread-replier";
import { slackConversationKey } from "@modules/slack/domain/slack-message";
import { SlackSocketModeGateway } from "@modules/slack/infrastructure/slack-socket-mode-gateway";
import { SlackWebApiClient } from "@modules/slack/infrastructure/slack-web-api-client";
import type { PiAgentFactory } from "./bootstrap-model-runtime";

export interface SlackRuntimeDependencies {
  readonly slackUserToken: string | undefined;
  readonly slackAppToken: string | undefined;
  readonly logger: Logger;
  readonly piAgentFactory: PiAgentFactory;
  readonly systemPrompt: string;
}

export function createSlackRuntime(dependencies: SlackRuntimeDependencies) {
  const { logger, piAgentFactory, systemPrompt } = dependencies;
  const slackLogger = logger.child({ component: "slack" });
  const slackApi =
    dependencies.slackUserToken && dependencies.slackAppToken
      ? new SlackWebApiClient(dependencies.slackUserToken, dependencies.slackAppToken)
      : undefined;
  const slackReplier = slackApi ? new SlackThreadReplier(slackApi, slackLogger) : undefined;
  const slackSystemPrompt = `${systemPrompt}\n\n${SLACK_SURFACE_INSTRUCTIONS}`;
  const slackConversationRunner =
    slackApi && slackReplier
      ? new SlackConversationRunner<SlackAgent>({
          logger: slackLogger,
          createAgent: (context) =>
            SlackAgent.create(piAgentFactory, context.message.channelId, slackSystemPrompt, {
              sessionKey: context.sessionKey ?? slackConversationKey(context.message),
              tools: (_toolContext, hooks) =>
                createSlackAgentTools({
                  replier: slackReplier,
                  getMessage: () => context.message,
                  onMessageSent: hooks.onMessageSent,
                }),
            }),
        })
      : undefined;
  const slackGateway = slackApi
    ? new SlackSocketModeGateway({ api: slackApi, logger: slackLogger })
    : undefined;

  return { slackGateway, slackConversationRunner };
}
