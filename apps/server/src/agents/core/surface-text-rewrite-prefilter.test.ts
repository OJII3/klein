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
    "その件はこれでいいけど、あれとこれはまだ確認中だよ。そこは任せる",
  ]) {
    assert.equal(shouldRewriteSurfaceText(text, "wordlist"), true, text);
  }
});

test("flags each added slop pattern on its own", () => {
  for (const text of [
    "この設計における課題を洗い出す",
    "性能の改善を実現した",
    "高速な応答が求められる",
    "ログを通じて原因が分かる",
    "変更していく中で気づいた",
    "定期的な点検を行う",
    "移行を実施します",
    "早めの対応が必要です",
    "確認が必要となります",
    "ご確認いただけますと幸いです",
  ]) {
    assert.equal(shouldRewriteSurfaceText(text, "wordlist"), true, text);
  }
});

test("does not flag three demonstratives spread across sentences", () => {
  const text = [
    "それについては明日見るよ。",
    "その前にこのログを読む必要がある。",
    "あれが原因かどうかはまだ分からないけど、たぶんそう。",
    "今日はここまでにする。",
  ].join("");
  assert.equal(shouldRewriteSurfaceText(text, "wordlist"), false, text);
  assert.equal(
    shouldRewriteSurfaceText("それは置いておくよ\nその件は明日確認する\nあれは任せる", "wordlist"),
    false,
  );
});

test("leaves natural Klein speech lines alone", () => {
  for (const text of [
    "読んだ",
    "N150で毎回全部通してるなら、要注意ワードで絞るのは妥当だと思う",
    "エラーの原因はたぶんそこだと思う。ログを貼ってくれれば見る",
    "その設定は残しておくよ",
    "それはそれらしい動きだけど、ファイルの方がまだ古いままになっているよ",
  ]) {
    assert.equal(shouldRewriteSurfaceText(text, "wordlist"), false, text);
  }
});

test("keeps every text eligible when the prefilter is off", () => {
  assert.equal(shouldRewriteSurfaceText("読んだ", "off"), true);
  assert.equal(shouldRewriteSurfaceText("", "off"), true);
});
