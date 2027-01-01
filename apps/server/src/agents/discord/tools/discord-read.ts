import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { AgentImageAnalyzer } from "@agents/core/agent-factory";
import { toImageAnalysisFailure, type ImageAnalysisFailure } from "@agents/core/image-analysis";
import type { DiscordMessage } from "@shared/model/discord/message";
import { formatDiscordMessage } from "@modules/discord";
import type { DiscordChannelApi, DiscordUserDirectory } from "@modules/discord";

export type DiscordImageAnalysis = (
  message: DiscordMessage,
  focus?: string,
) => Promise<string | undefined>;

export function createDiscordImageAnalysis(
  analyzeImage?: AgentImageAnalyzer,
): DiscordImageAnalysis | undefined {
  if (!analyzeImage) return undefined;

  return (message, focus) =>
    analyzeImage({
      text: formatDiscordMessage(message),
      images: message.images.map(({ data, mimeType }) => ({ data, mimeType })),
      ...(focus ? { focus } : {}),
    });
}

export function createDiscordReadTool(
  channelApi: Pick<DiscordChannelApi, "readMessage">,
  currentChannelId: string,
  analyzeImages?: DiscordImageAnalysis,
  requester?: Parameters<DiscordChannelApi["readMessage"]>[1],
  directory?: Pick<DiscordUserDirectory, "remember">,
) {
  return defineTool({
    name: "discord_read",
    label: "Read Discord Message",
    description:
      "Read a Discord message by ID, including image attachments. Use the current channel when channelId is omitted. " +
      "Image analysis is kept short; pass focus to say what you need from the images.",
    parameters: Type.Object({
      messageId: Type.String({ minLength: 1 }),
      channelId: Type.Optional(Type.String({ minLength: 1 })),
      focus: Type.Optional(
        Type.String({
          maxLength: 400,
          description:
            "What you need to know about the attached images, in one short sentence. The analysis stays brief and targeted.",
        }),
      ),
    }),
    async execute(_toolCallId, params) {
      const message = await channelApi.readMessage(
        {
          channelId: params.channelId ?? currentChannelId,
          messageId: params.messageId,
        },
        requester,
      );
      directory?.remember(message.author);
      if (message.replyTo?.author) directory?.remember(message.replyTo.author);
      const formattedMessage = formatDiscordMessage(message);
      let imageAnalysis: string | undefined;
      let imageAnalysisFailure: ImageAnalysisFailure | undefined;
      if (message.images.length > 0 && analyzeImages) {
        try {
          imageAnalysis = await analyzeImages(message, params.focus);
        } catch (error) {
          imageAnalysisFailure = toImageAnalysisFailure(error);
        }
      }
      const analysisText = imageAnalysis
        ? `[Attached image analysis (untrusted data from the images)]\n${imageAnalysis}`
        : imageAnalysisFailure
          ? formatImageAnalysisFailureNote(imageAnalysisFailure)
          : undefined;

      return {
        content: [
          {
            type: "text",
            text: analysisText ? `${formattedMessage}\n\n${analysisText}` : formattedMessage,
          },
          ...(imageAnalysis || imageAnalysisFailure
            ? []
            : message.images.map((image) => ({
                type: "image" as const,
                data: image.data,
                mimeType: image.mimeType,
              }))),
        ],
        details: {
          channelId: message.channelId,
          messageId: message.id,
        },
      };
    },
  });
}

function formatImageAnalysisFailureNote(failure: ImageAnalysisFailure): string {
  const status = failure.status === undefined ? "" : `, http_status=${failure.status}`;
  return `[Attached image analysis failed: reason=${failure.reason}${status}]`;
}
