import assert from "node:assert/strict";
import test from "node:test";

import { diffText, type TextDiffPart } from "./text-diff";

function join(parts: readonly TextDiffPart[]): string {
  return parts.map((part) => part.text).join("");
}

test("diffText preserves both texts and marks changed words", () => {
  const original =
    "\u3053\u306e\u8a2d\u5b9a\u306f\u305d\u306e\u307e\u307e\u52b9\u304f\u3057\u3001\u554f\u984c\u304c\u3042\u3063\u3066\u3082\u9759\u304b\u306b\u58ca\u308c\u308b\u3060\u3051\u3060\u3088";
  const rewritten =
    "\u3053\u306e\u8a2d\u5b9a\u306f\u305d\u306e\u307e\u307e\u53cd\u6620\u3055\u308c\u308b\u3057\u3001\u554f\u984c\u304c\u3042\u3063\u3066\u3082\u6c17\u3065\u304b\u306a\u3044\u3046\u3061\u306b\u52d5\u304b\u306a\u304f\u306a\u308b\u3060\u3051\u3060\u3088";

  const diff = diffText(original, rewritten);

  assert.equal(join(diff.original), original);
  assert.equal(join(diff.rewritten), rewritten);
  assert.ok(diff.original.some((part) => part.kind === "removed"));
  assert.ok(diff.rewritten.some((part) => part.kind === "added"));
});

test("diffText returns one equal part for unchanged text", () => {
  const text = "\u540c\u3058\u6587\u7ae0";
  const diff = diffText(text, text);

  assert.deepEqual(diff, {
    original: [{ kind: "equal", text, offset: 0 }],
    rewritten: [{ kind: "equal", text, offset: 0 }],
  });
});

test("diffText keeps line breaks and Latin text", () => {
  const original = "first line\nsecond line";
  const rewritten = "first line\nsecond line changed";

  const diff = diffText(original, rewritten);

  assert.equal(join(diff.original), original);
  assert.equal(join(diff.rewritten), rewritten);
  assert.ok(diff.rewritten.some((part) => part.kind === "added" && part.text.includes("changed")));
});
