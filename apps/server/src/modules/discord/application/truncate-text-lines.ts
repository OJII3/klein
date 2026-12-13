import { DISCORD_TEXT_DISPLAY_LIMIT } from "../domain/discord-text";

export function truncateTextLines(
  lines: readonly string[],
  limit: number = DISCORD_TEXT_DISPLAY_LIMIT,
): string {
  let text = "";
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const candidate = text ? `${text}\n${line}` : line;
    if (candidate.length > limit) {
      const remaining = lines.length - index;
      return `${text}\n…ほか ${remaining} 件`;
    }
    text = candidate;
  }
  return text;
}
