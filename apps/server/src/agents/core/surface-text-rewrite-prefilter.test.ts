import assert from "node:assert/strict";
import test from "node:test";

import { shouldRewriteSurfaceText } from "./surface-text-rewrite-prefilter";

test("flags lines with calqued, redundant, or formal AI-slop Japanese", () => {
  for (const text of [
    "この設定はそのまま効くし、問題があっても静かに壊れるだけだよ",
    "それは置いておいてあるから、それが動くかどうかはそのあとで確認するよ",
    "昨日話した件は、ファイルの方がまだ古いままになっている状態です",
    "この変更を適用することができます",
    "その設定を有効にすることで、効率的な運用ができます",
    "原因を特定する必要があります",
    "まずはドキュメントを確認するという点で合っています",
    "この案は実現可能でしょう",
  ]) {
    assert.equal(shouldRewriteSurfaceText(text, "wordlist"), true, text);
  }
});

test("leaves natural Klein speech lines alone", () => {
  for (const text of [
    "読んだ",
    "N150で毎回全部通してるなら、要注意ワードで絞るのは妥当だと思う",
    "エラーの原因はたぶんそこだと思う。ログを貼ってくれれば見る",
    "その設定は残しておくよ",
  ]) {
    assert.equal(shouldRewriteSurfaceText(text, "wordlist"), false, text);
  }
});

test("keeps every text eligible when the prefilter is off", () => {
  assert.equal(shouldRewriteSurfaceText("読んだ", "off"), true);
  assert.equal(shouldRewriteSurfaceText("", "off"), true);
});
