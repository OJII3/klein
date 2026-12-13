import assert from "node:assert/strict";
import test from "node:test";

import { DISCORD_TEXT_DISPLAY_LIMIT } from "../domain/discord-text";
import { truncateTextLines } from "./truncate-text-lines";

test("truncates long lists and reports the remaining line count", () => {
  assert.equal(truncateTextLines(["a", "b", "c"], 2), "a\n…ほか 2 件");
  assert.equal(truncateTextLines(["a", "b"], 10), "a\nb");
});

test("keeps every line that fits within the text display limit", () => {
  const lines = Array.from({ length: 100 }, (_, index) => `line-${index}`);
  const text = truncateTextLines(lines);

  assert.equal(text, lines.join("\n"));
  assert.ok(text.length <= DISCORD_TEXT_DISPLAY_LIMIT);
});
