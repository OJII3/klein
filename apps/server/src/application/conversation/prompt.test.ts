import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import { join, resolve } from "node:path";

import {
  loadConversationPromptSources,
  loadPromptFile,
  NO_PROMPT_CAPABILITIES,
  renderConditionalPrompt,
  renderConversationSystemPrompt,
  resolveConversationPromptCapabilities,
} from "./prompt";
import { createTempDir } from "../../testing/temp-dir";

test("loads and trims an external system prompt", async () => {
  await using temp = await createTempDir("klein-prompt-");
  const directory = temp.path;
  const promptPath = join(directory, "SOUL.md");
  await writeFile(promptPath, "\n  Be helpful.\n\n", "utf8");

  assert.equal(await loadPromptFile(promptPath), "Be helpful.");
});

test("rejects a missing system prompt", async () => {
  await assert.rejects(loadPromptFile("config/does-not-exist.md"), /System prompt was not found:/);
});

test("renders only conditional sections whose capabilities are enabled", () => {
  const template = [
    "# Base",
    "",
    "Shared rule.",
    "",
    "<!-- only: owner -->",
    "Owner rule.",
    "<!-- /only -->",
    "",
    "<!-- only: initiative -->",
    "Initiative rule.",
    "<!-- /only -->",
    "",
    "<!-- only: self-directed -->",
    "Self-directed rule.",
    "<!-- /only -->",
    "",
    "Trailing shared rule.",
  ].join("\n");

  const publicPrompt = renderConditionalPrompt(template, NO_PROMPT_CAPABILITIES);
  assert.match(publicPrompt, /Shared rule\./u);
  assert.match(publicPrompt, /Trailing shared rule\./u);
  assert.doesNotMatch(publicPrompt, /Owner rule\.|Initiative rule\.|Self-directed rule\./u);
  assert.doesNotMatch(publicPrompt, /<!--/u);
  assert.doesNotMatch(publicPrompt, /\n{3,}/u);

  const ownerPrompt = renderConditionalPrompt(template, {
    owner: true,
    initiative: false,
    selfDirected: false,
  });
  assert.match(ownerPrompt, /Owner rule\./u);
  assert.doesNotMatch(ownerPrompt, /Initiative rule\.|Self-directed rule\./u);
});

test("requires every capability listed on a conditional section", () => {
  const template = "A\n<!-- only: owner, self-directed -->\nB\n<!-- /only -->\nC";

  assert.equal(
    renderConditionalPrompt(template, { owner: true, initiative: false, selfDirected: false }),
    "A\nC",
  );
  assert.equal(
    renderConditionalPrompt(template, { owner: true, initiative: false, selfDirected: true }),
    "A\nB\nC",
  );
});

test("rejects unknown and unbalanced prompt capabilities", () => {
  assert.throws(
    () =>
      renderConditionalPrompt("<!-- only: admin -->\nX\n<!-- /only -->", NO_PROMPT_CAPABILITIES),
    /Unknown prompt capability: admin/u,
  );
  assert.throws(
    () => renderConditionalPrompt("<!-- only: owner -->\nX", NO_PROMPT_CAPABILITIES),
    /was not closed/u,
  );
  assert.throws(
    () => renderConditionalPrompt("X\n<!-- /only -->", NO_PROMPT_CAPABILITIES),
    /without a matching open/u,
  );
});

test("loads conversation prompt sources and appends proactivity per capabilities", async () => {
  await using temp = await createTempDir("klein-prompt-");
  const directory = temp.path;
  const promptPath = join(directory, "SOUL.md");
  const proactivityPromptPath = join(directory, "PROACTIVITY.md");
  await writeFile(promptPath, "Base.\n<!-- only: owner -->\nOwner-only.\n<!-- /only -->\n", "utf8");
  await writeFile(
    proactivityPromptPath,
    "Proactive.\n<!-- only: initiative -->\nGoal.\n<!-- /only -->\n",
    "utf8",
  );

  const sources = await loadConversationPromptSources({
    systemPromptFile: promptPath,
    proactivityPromptFile: proactivityPromptPath,
  });

  assert.equal(
    renderConversationSystemPrompt(sources, NO_PROMPT_CAPABILITIES),
    "Base.\n\nProactive.",
  );
  assert.equal(
    renderConversationSystemPrompt(sources, {
      owner: true,
      initiative: true,
      selfDirected: false,
    }),
    "Base.\nOwner-only.\n\nProactive.\nGoal.",
  );

  const withoutProactivity = await loadConversationPromptSources({
    systemPromptFile: promptPath,
  });
  assert.equal(renderConversationSystemPrompt(withoutProactivity, NO_PROMPT_CAPABILITIES), "Base.");
});

test("rejects a missing proactivity prompt", async () => {
  await using temp = await createTempDir("klein-prompt-");
  const directory = temp.path;
  const promptPath = join(directory, "SOUL.md");
  await writeFile(promptPath, "Be helpful.\n", "utf8");

  await assert.rejects(
    loadConversationPromptSources({
      systemPromptFile: promptPath,
      proactivityPromptFile: join(directory, "missing.md"),
    }),
    /System prompt was not found:/,
  );
});

test("rejects malformed conditional markers while loading prompt sources", async () => {
  await using temp = await createTempDir("klein-prompt-");
  const directory = temp.path;
  const promptPath = join(directory, "SOUL.md");
  await writeFile(promptPath, "Base.\n<!-- only: unknown -->\nX\n<!-- /only -->\n", "utf8");

  await assert.rejects(
    loadConversationPromptSources({ systemPromptFile: promptPath }),
    /Unknown prompt capability: unknown/u,
  );
});

test("resolves prompt capabilities from access scope and enabled features", () => {
  assert.deepEqual(
    resolveConversationPromptCapabilities({
      ownerFeaturesAllowed: true,
      ownerUserId: "123",
      accessScope: "owner:123",
      proactivityEnabled: true,
      initiativeAvailable: true,
      selfDirectedCheckInsEnabled: true,
    }),
    { owner: true, initiative: true, selfDirected: true },
  );

  assert.deepEqual(
    resolveConversationPromptCapabilities({
      ownerFeaturesAllowed: false,
      ownerUserId: "123",
      accessScope: "user:456",
      proactivityEnabled: true,
      initiativeAvailable: true,
      selfDirectedCheckInsEnabled: true,
    }),
    { owner: false, initiative: true, selfDirected: false },
  );

  assert.deepEqual(
    resolveConversationPromptCapabilities({
      ownerFeaturesAllowed: false,
      ownerUserId: "123",
      accessScope: "public",
      proactivityEnabled: true,
      initiativeAvailable: true,
      selfDirectedCheckInsEnabled: true,
    }),
    { owner: false, initiative: false, selfDirected: false },
  );

  assert.deepEqual(
    resolveConversationPromptCapabilities({
      ownerFeaturesAllowed: false,
      ownerUserId: "123",
      accessScope: "owner:123",
      proactivityEnabled: true,
      initiativeAvailable: true,
      selfDirectedCheckInsEnabled: true,
    }),
    { owner: false, initiative: false, selfDirected: false },
  );

  assert.deepEqual(
    resolveConversationPromptCapabilities({
      ownerFeaturesAllowed: true,
      ownerUserId: "123",
      accessScope: "owner:123",
      proactivityEnabled: false,
      initiativeAvailable: true,
      selfDirectedCheckInsEnabled: true,
    }),
    { owner: true, initiative: false, selfDirected: false },
  );

  assert.deepEqual(
    resolveConversationPromptCapabilities({
      ownerFeaturesAllowed: true,
      ownerUserId: undefined,
      accessScope: "owner:123",
      proactivityEnabled: true,
      initiativeAvailable: true,
      selfDirectedCheckInsEnabled: true,
    }),
    { owner: false, initiative: false, selfDirected: false },
  );
});

test("gates owner and proactivity sections in the bundled klein prompts", async () => {
  const sources = await loadConversationPromptSources({
    systemPromptFile: resolve("config/klein/SOUL.md"),
    proactivityPromptFile: resolve("config/PROACTIVITY.md"),
  });

  const ownerPrompt = renderConversationSystemPrompt(sources, {
    owner: true,
    initiative: true,
    selfDirected: true,
  });
  assert.match(ownerPrompt, /merge the PR/u);
  assert.match(ownerPrompt, /build or fix it/u);
  assert.match(ownerPrompt, /goal_create/u);
  assert.match(ownerPrompt, /### Self-Directed Time/u);
  assert.match(ownerPrompt, /initiative\.result/u);

  const publicPrompt = renderConversationSystemPrompt(sources, NO_PROMPT_CAPABILITIES);
  assert.doesNotMatch(publicPrompt, /merge the PR/u);
  assert.doesNotMatch(publicPrompt, /build or fix it/u);
  assert.match(publicPrompt, /missing capability/u);
  assert.doesNotMatch(publicPrompt, /goal_create/u);
  assert.doesNotMatch(publicPrompt, /### Self-Directed Time/u);
  assert.doesNotMatch(publicPrompt, /initiative\.result/u);
  assert.doesNotMatch(publicPrompt, /<!--/u);
  assert.match(publicPrompt, /### When to Reply vs\. Stay Silent/u);

  const linkedPrompt = renderConversationSystemPrompt(
    sources,
    resolveConversationPromptCapabilities({
      ownerFeaturesAllowed: false,
      ownerUserId: "123",
      accessScope: "user:456",
      proactivityEnabled: true,
      initiativeAvailable: true,
      selfDirectedCheckInsEnabled: true,
    }),
  );
  assert.doesNotMatch(linkedPrompt, /merge the PR/u);
  assert.doesNotMatch(linkedPrompt, /build or fix it/u);
  assert.match(linkedPrompt, /goal_create/u);
  assert.doesNotMatch(linkedPrompt, /### Self-Directed Time/u);
});

test("gates owner-only yachiyo instructions the same way", async () => {
  const sources = await loadConversationPromptSources({
    systemPromptFile: resolve("config/yachiyo/SOUL.md"),
  });

  const ownerPrompt = renderConversationSystemPrompt(sources, {
    owner: true,
    initiative: false,
    selfDirected: false,
  });
  assert.match(ownerPrompt, /オーナーとの会話/u);
  assert.match(ownerPrompt, /コーディングタスクへの委譲/u);
  assert.doesNotMatch(ownerPrompt, /ブラウザ操作への委譲/u);

  const publicPrompt = renderConversationSystemPrompt(sources, NO_PROMPT_CAPABILITIES);
  assert.doesNotMatch(publicPrompt, /オーナーとの会話/u);
  assert.doesNotMatch(publicPrompt, /コーディングタスクへの委譲/u);
  assert.doesNotMatch(publicPrompt, /ブラウザ操作への委譲/u);
  assert.doesNotMatch(publicPrompt, /<!--/u);
});
