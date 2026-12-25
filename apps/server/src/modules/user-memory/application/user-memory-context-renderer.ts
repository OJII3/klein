import {
  hasUserMemoryContent,
  type UserMemory,
  type UserMemoryIdentity,
} from "../domain/user-memory";

const SUMMARY_MAX_CHARS = 240;
const FACTS_MAX_CHARS = 800;
const HISTORY_MAX_CHARS = 400;
const IN_COMMON_MAX_CHARS = 120;
const STRENGTHENING_MAX_CHARS = 120;
const RECENT_MAX_CHARS = 200;
const NAME_HEADER_MAX_CHARS = 80;
const DEFAULT_CONTEXT_MAX_CHARS = 2_000;
const FIRST_SPEAKER_CONTEXT_MAX_CHARS = 2_000;

export interface UserMemoryContextRenderOptions {
  readonly fullReadHint: boolean;
  readonly maxChars?: number;
}

export interface FirstSpeakerUserMemoryRenderOptions {
  readonly fullReadHint?: boolean;
}

export function renderUserMemoryForContext(
  memory: UserMemory,
  options: UserMemoryContextRenderOptions,
): string {
  const maxChars = options.maxChars ?? DEFAULT_CONTEXT_MAX_CHARS;
  const summary = projectSummary(memory.summary);
  const facts = projectSection(memory.facts, FACTS_MAX_CHARS, "facts");
  const history = projectSection(memory.history, HISTORY_MAX_CHARS, "history");
  const inCommon = projectSectionWithoutMarker(memory.inCommon, IN_COMMON_MAX_CHARS);
  const strengthening = projectSectionWithoutMarker(memory.strengthening, STRENGTHENING_MAX_CHARS);
  const recent = projectSectionWithoutMarker(memory.recent, RECENT_MAX_CHARS);

  const body = [
    renderNameHeader(memory),
    ...(memory.summary.trim() ? [summary.text] : []),
    ...(memory.impression !== 0 ? [`impression: ${memory.impression}`] : []),
    `## Facts\n\n${facts.text}`,
    `## History\n\n${history.text}`,
    `## In common\n\n${inCommon.text}`,
    `## Strengthening\n\n${strengthening.text}`,
    `## Recent\n\n${recent.text}`,
  ].join("\n\n");

  const dropped =
    summary.trimmed ||
    facts.trimmed ||
    history.trimmed ||
    inCommon.trimmed ||
    strengthening.trimmed ||
    recent.trimmed;
  if (!dropped && body.length <= maxChars) return body;

  const hintBlock = options.fullReadHint ? `\n\n${renderFullReadHint(memory.discordId)}` : "";
  const bodyBudget = Math.max(0, maxChars - hintBlock.length);
  return `${truncateAtLineBoundary(body, bodyBudget)}${hintBlock}`.trimEnd();
}

export function renderFirstSpeakerUserMemory(
  identity: UserMemoryIdentity,
  memory: UserMemory | undefined,
  options: FirstSpeakerUserMemoryRenderOptions = {},
): string {
  const person =
    identity.displayName === identity.username
      ? identity.displayName
      : `${identity.displayName} (@${identity.username})`;

  if (!memory || !hasUserMemoryContent(memory)) {
    return `This is the first message from ${person} in this conversation, and there is no stored memory of them yet. This is your first meeting.`;
  }

  const prefix = `This is the first message from ${person} in this conversation. Their memory from past conversations follows.\n\n`;
  const wrapperLength = "<user-memory>\n".length + "\n</user-memory>".length;
  const maxChars = Math.max(0, FIRST_SPEAKER_CONTEXT_MAX_CHARS - prefix.length - wrapperLength);
  const rendered = renderUserMemoryForContext(memory, {
    fullReadHint: options.fullReadHint ?? true,
    maxChars,
  });
  return `${prefix}${rendered.trim()}`;
}

function renderNameHeader(memory: UserMemory): string {
  const lines = [`# ${memory.displayName} (@${memory.discordId})`];
  const optionalLines = [
    memory.nickname !== undefined ? `nickname: ${JSON.stringify(memory.nickname)}` : undefined,
    memory.firstName !== undefined ? `first_name: ${JSON.stringify(memory.firstName)}` : undefined,
    memory.lastName !== undefined ? `last_name: ${JSON.stringify(memory.lastName)}` : undefined,
  ].filter((line): line is string => line !== undefined);

  let length = lines[0]?.length ?? 0;
  for (const line of optionalLines) {
    if (length + 1 + line.length > NAME_HEADER_MAX_CHARS) continue;
    lines.push(line);
    length += 1 + line.length;
  }

  const header = lines.join("\n");
  return header.length > NAME_HEADER_MAX_CHARS ? header.slice(0, NAME_HEADER_MAX_CHARS) : header;
}

function projectSummary(summary: string): { readonly text: string; readonly trimmed: boolean } {
  const value = summary.trim();
  const trimmed = value.length > SUMMARY_MAX_CHARS;
  const text = trimmed ? value.slice(0, SUMMARY_MAX_CHARS) : value;
  return { text: `summary: ${JSON.stringify(text)}`, trimmed };
}

function projectSection(
  content: string,
  maxChars: number,
  kind: "facts" | "history",
): { readonly text: string; readonly trimmed: boolean } {
  const lines = splitLines(content);
  const full = lines.join("\n");
  if (full.length <= maxChars) return { text: full, trimmed: false };

  const marker = (omitted: number): string =>
    kind === "facts"
      ? `- (${omitted} more facts omitted)`
      : `- (${omitted} earlier entries omitted)`;
  const reserve = marker(lines.length).length + 1;
  const budget = Math.max(0, maxChars - reserve);
  const retained: string[] = [];
  let used = 0;

  if (kind === "facts") {
    for (const line of lines) {
      const next = used === 0 ? line.length : used + 1 + line.length;
      if (next > budget) break;
      retained.push(line);
      used = next;
    }
  } else {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index];
      if (line === undefined) continue;
      const next = used === 0 ? line.length : used + 1 + line.length;
      if (next > budget) break;
      retained.unshift(line);
      used = next;
    }
  }

  if (retained.length === 0) {
    const single = kind === "facts" ? lines[0] : lines.at(-1);
    if (single !== undefined) {
      retained.push(single.slice(0, budget));
    }
  }

  const omitted = Math.max(1, lines.length - retained.length);
  const markerLine = marker(omitted);
  const text =
    kind === "facts" ? [...retained, markerLine].join("\n") : [markerLine, ...retained].join("\n");
  return { text, trimmed: true };
}

function projectSectionWithoutMarker(
  content: string,
  maxChars: number,
): { readonly text: string; readonly trimmed: boolean } {
  const lines = splitLines(content);
  const full = lines.join("\n");
  if (full.length <= maxChars) return { text: full, trimmed: false };

  const retained: string[] = [];
  let used = 0;
  for (const line of lines) {
    const next = used === 0 ? line.length : used + 1 + line.length;
    if (next > maxChars) break;
    retained.push(line);
    used = next;
  }
  if (retained.length === 0 && lines[0] !== undefined) {
    retained.push(lines[0].slice(0, maxChars));
  }
  return { text: retained.join("\n"), trimmed: true };
}

function splitLines(content: string): string[] {
  return content
    .trim()
    .split("\n")
    .filter((line) => line.trim().length > 0);
}

function renderFullReadHint(discordId: string): string {
  return `Older entries are omitted. Use user_memory_get (via tool_search, discord_id "${discordId}") to read the full memory when you need more detail.`;
}

function truncateAtLineBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;

  const kept: string[] = [];
  let used = 0;
  for (const line of text.split("\n")) {
    const next = kept.length === 0 ? line.length : used + 1 + line.length;
    if (next > maxChars) break;
    kept.push(line);
    used = next;
  }

  while (kept.length > 0) {
    const last = kept.at(-1)?.trim() ?? "";
    if (last === "" || /^##\s/u.test(last)) {
      kept.pop();
      continue;
    }
    break;
  }

  return kept.join("\n");
}
