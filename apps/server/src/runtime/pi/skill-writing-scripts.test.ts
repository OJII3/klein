import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";

import { createTempDir } from "../../testing/temp-dir";

const scripts = resolve("config/skills/writing/scripts");

function run(script: string, args: readonly string[]): ReturnType<typeof spawnSync> {
  const result = spawnSync("python3", [join(scripts, script), ...args], { encoding: "utf8" });
  assert.equal(
    result.error,
    undefined,
    `python3 is required to run the writing scripts: ${result.error}`,
  );
  return result;
}

const DESIGN = `# 灯台

## Aim

Reader: 静かな幻想短編を読む大人
Length: 12000
Register: 常体
Arrival: 少女は待つことを選び直す

## Frame

Person: 三人称限定
Tense: past
Distance: middle, close at the storm
Knowledge: 他人の内心は報告しない

## Scenes

### Scene 1

Where: 灯台の下、夕暮れ
Want: 少女は弟の船を見つけたい
Obstacle: 霧で海が見えない
Change: 少女は灯りを点ける

## Questions

- [?] 弟の船の名前
`;

const STYLE = `# Style Contract

平均35字、最大90字。短い文は決断の直後に置く。
文末は「〜た。」と「〜だ。」を混ぜる。比喩は1シーンに1つ。
会話は口語、地の文は常体で統一する。段落は三行までを目安にする。

## Banned

- 感情のラベル
- 副詞の強調
- 直前の文を説明する要約
`;

async function writeWork(
  design: string,
  style: string = STYLE,
): Promise<{ path: string } & AsyncDisposable> {
  const temp = await createTempDir("klein-writing-work-");
  await mkdir(join(temp.path, "manuscript"), { recursive: true });
  await writeFile(join(temp.path, "design.md"), design, "utf8");
  await writeFile(join(temp.path, "style.md"), style, "utf8");
  return {
    path: temp.path,
    [Symbol.asyncDispose]: () => temp[Symbol.asyncDispose](),
  };
}

test("passes the design gate when aim, frame, scene cards, and banned moves are settled", async () => {
  await using work = await writeWork(DESIGN);
  const result = run("check_design.py", [work.path]);

  assert.equal(result.status, 0, String(result.stdout));
  assert.match(String(result.stdout), /PASS/u);
});

test("fails the design gate on an empty scene change and an unresolved arrival", async () => {
  await using work = await writeWork(
    DESIGN.replace("Change: 少女は灯りを点ける", "Change: ").replace(
      "Arrival: 少女は待つことを選び直す",
      "Arrival: [?]",
    ),
  );
  const result = run("check_design.py", [work.path]);

  assert.equal(result.status, 1);
  assert.match(String(result.stdout), /Aim\.Arrival: unresolved placeholder/u);
  assert.match(String(result.stdout), /Scene 1\.Change: missing or empty/u);
});

test("flags AI-flavored prose and leaves clean prose alone", async () => {
  await using work = await writeWork(DESIGN);
  const manuscript = join(work.path, "manuscript");
  const clean = join(manuscript, "01.md");
  const machine = join(manuscript, "02.md");
  await writeFile(
    clean,
    "灯りを点けると、窓の外の霧が薄くなった。少女は油差しを置いた。\n\n「まだ帰らないの」\n\n老人は薪をくべた。炎が低くなり、また高くなる。少女は答えなかった。\n",
    "utf8",
  );
  await writeFile(
    machine,
    [
      "そして、彼女は立っていた。とても静かな夜だった。",
      "しかし、海は見えなかった。風は冷たかった。",
      "また、彼女は空を見上げた。星はなかった。",
      "そして、彼女は歩き出した。道は細かった。",
      "しかし、音がした。誰かがいた。",
      "また、彼女は立ち止まった。息は白かった。",
      "そして、彼女は存在の意味を考えた。瞬間は永遠だった。",
      "つまり、これは運命なのだった。彼女は現実を受け入れたのだった。",
    ].join("\n\n") + "\n",
    "utf8",
  );

  const cleanOnly = run("check_prose.py", [clean]);
  assert.equal(cleanOnly.status, 0, String(cleanOnly.stdout));
  assert.doesNotMatch(String(cleanOnly.stdout), /^ {2}ai /mu);

  const both = run("check_prose.py", [manuscript]);
  assert.equal(both.status, 0, String(both.stdout));
  assert.match(String(both.stdout), /ai connective_open/u);
  assert.match(String(both.stdout), /ai abstract_nouns/u);

  const strict = run("check_prose.py", [manuscript, "--strict-ai"]);
  assert.equal(strict.status, 1);
});

test("fails the design gate when the banned list has one entry", async () => {
  await using work = await writeWork(
    DESIGN,
    STYLE.replace("## Banned", "文体は一定に保つ。段落は三行まで。\n\n## Banned").replace(
      "- 副詞の強調\n- 直前の文を説明する要約\n",
      "",
    ),
  );
  const result = run("check_design.py", [work.path]);

  assert.equal(result.status, 1);
  assert.match(String(result.stdout), /fewer than three banned moves/u);
});

test("reports an ending run of three sentences and ignores dialogue and word prefixes", async () => {
  await using work = await writeWork(DESIGN);
  const manuscript = join(work.path, "manuscript");
  const runFile = join(manuscript, "run.md");
  const prefixFile = join(manuscript, "prefix.md");
  await writeFile(runFile, "彼は歩いた。彼女は笑った。空は暗かった。\n", "utf8");
  await writeFile(
    prefixFile,
    [
      "またたく間に夜が更けた。窓の外は暗い。",
      "一方通行の標識が傾いていた。錆びている。",
      "なおさら、彼女は急いだ。足音が響く。",
      "「とても寒いね」",
      "「とてもね」",
      "「とても」",
      "彼女は立ち止まった。息が白い。",
      "空には月があった。雲が流れる。",
    ].join("\n\n") + "\n",
    "utf8",
  );

  const runResult = run("check_prose.py", [runFile]);
  assert.equal(runResult.status, 0, String(runResult.stdout));
  assert.match(String(runResult.stdout), /ending_run — 3 sentences end with 'た'/u);

  const prefixResult = run("check_prose.py", [prefixFile]);
  assert.equal(prefixResult.status, 0, String(prefixResult.stdout));
  assert.doesNotMatch(String(prefixResult.stdout), /ai connective_open/u);
  assert.doesNotMatch(String(prefixResult.stdout), /ai intensifiers/u);
});
