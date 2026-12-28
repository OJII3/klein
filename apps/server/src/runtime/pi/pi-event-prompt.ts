import type { AgentEvent } from "@shared/model/agent/agent-event";
import type { AgentImage, AgentPrompt } from "@agents/core/agent-runtime";
import { formatJapanTimestamp } from "@shared/kernel/japan-time";

export function createPiEventPrompt(event: AgentEvent): AgentPrompt {
  const metadata = JSON.stringify({
    type: event.type,
    source: event.source,
    occurredAt: `${formatJapanTimestamp(event.occurredAt, "sv-SE", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })} JST`,
  })
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e");
  const texts: string[] = [];
  const images: AgentImage[] = [];
  for (const block of event.content) {
    if (block.type === "text") texts.push(block.text);
    else images.push({ data: block.data, mimeType: block.mimeType });
  }

  return {
    traceId: event.id,
    eventId: event.id,
    text: `<event-metadata>\n${metadata}\n</event-metadata>\n\n${texts.join("\n\n")}`,
    images,
  };
}
