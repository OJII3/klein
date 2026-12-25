import assert from "node:assert/strict";
import test from "node:test";

import { renderWorkerSecretsSection, renderWorkerDelegationSection } from "./worker-agent";

test("renders browser, coding, and shell capabilities when enabled", () => {
  const section = renderWorkerDelegationSection({
    browserAvailable: true,
    codingAvailable: true,
    shell: "sandbox",
    secretsAvailable: true,
    watchAvailable: true,
  });

  assert.match(section, /worker_start/);
  assert.match(section, /agent-browser/);
  assert.match(section, /coding_session_start/);
  assert.match(section, /sandboxed shell/);
  assert.match(section, /Missing CLI tools can be installed into the sandbox's `~\/\.local\/bin`/);
  assert.match(section, /secret_request/);
  assert.match(section, /Never ask the user to paste a password/);
  assert.match(section, /watch_add/);
  assert.match(section, /one git repository inside the allowed roots/);
  assert.match(section, /file tools confined to that project/);
  assert.match(section, /shell commands run in a sandbox/);
  assert.match(
    section,
    /Cloning or inspecting a GitHub repository \(files, history, issues, pull requests\) and other repository or shell work/,
  );
  assert.match(section, /Hand off roughly in a short line/);
  assert.match(section, /active workers is limited/i);
  assert.match(section, /improving Klein itself/);
  assert.match(section, /call `discord_silent` if it only reports background bookkeeping/);
  assert.match(section, /can act on this machine through its shell or a coding backend/);
  assert.match(section, /calling the tool directly instead of wrapping it in `codemode`/);
  assert.doesNotMatch(section, /Your own lack of direct access is not evidence/);
  assert.doesNotMatch(section, /not available in this conversation/);
});

test("makes worker_start the first tool call for delegated work with examples", () => {
  const section = renderWorkerDelegationSection({
    browserAvailable: true,
    codingAvailable: true,
    shell: "sandbox",
    secretsAvailable: true,
    watchAvailable: true,
  });

  assert.match(section, /make `worker_start` the FIRST tool call of the turn/);
  assert.match(section, /before or together with `discord_send`/);
  assert.match(
    section,
    /Never send a reply that promises to look into something later without calling `worker_start` in that same turn/,
  );
  assert.match(
    section,
    /worker_start\(\{"prompt": "Research and compare these three libraries"\}\)/,
  );
  assert.match(
    section,
    /discord_send` directly \(no worker\); unaddressed chatter → `discord_silent`/,
  );
});

test("tells the conversation agent to speak as the one who did the work", () => {
  const section = renderWorkerDelegationSection({
    browserAvailable: false,
    codingAvailable: false,
    secretsAvailable: false,
    watchAvailable: false,
  });

  assert.match(section, /speak as the one who did the work/);
  assert.match(section, /never say you had, let, or made a worker do something/);
  assert.match(section, /「ワーカーに調べさせる」/);
  assert.doesNotMatch(section, /Cloning or inspecting a GitHub repository/);
});

test("scopes repository and shell delegation wording to available capabilities", () => {
  const codingOnly = renderWorkerDelegationSection({
    browserAvailable: false,
    codingAvailable: true,
    secretsAvailable: false,
    watchAvailable: false,
  });
  assert.match(
    codingOnly,
    /Cloning or inspecting a GitHub repository \(files, history, issues, pull requests\) and other repository work/,
  );
  assert.doesNotMatch(codingOnly, /repository or shell work/);
  assert.doesNotMatch(codingOnly, /Shell work on this machine/);

  const shellOnly = renderWorkerDelegationSection({
    browserAvailable: false,
    codingAvailable: false,
    shell: "sandbox",
    secretsAvailable: false,
    watchAvailable: false,
  });
  assert.match(shellOnly, /Shell work on this machine/);
  assert.doesNotMatch(shellOnly, /Cloning or inspecting a GitHub repository/);
});

test("notes disabled capabilities without claiming owner permissions", () => {
  const section = renderWorkerDelegationSection({
    browserAvailable: false,
    codingAvailable: false,
    secretsAvailable: false,
    watchAvailable: false,
  });

  assert.match(section, /worker_start/);
  assert.match(section, /does not have/);
  assert.match(section, /or a shell or asking the linked user for secrets/);
  assert.match(section, /asking the linked user for secrets/);
  assert.doesNotMatch(section, /owner permissions/);
  assert.doesNotMatch(section, /can act on this machine through its shell or a coding backend/);
  assert.doesNotMatch(section, /watch_add/);
});

test("mentions only the capabilities that are unavailable", () => {
  const section = renderWorkerDelegationSection({
    browserAvailable: true,
    codingAvailable: false,
    secretsAvailable: false,
    watchAvailable: false,
  });

  assert.match(section, /agent-browser/);
  assert.match(section, /does not have coding session delegation via `coding_session_start`/);
  assert.match(
    section,
    /does not have coding session delegation via `coding_session_start` or a shell or asking the linked user for secrets/,
  );
  assert.doesNotMatch(section, /does not have real browser use via `agent-browser`/);
  assert.doesNotMatch(section, /can act on this machine through its shell or a coding backend/);
});

test("describes the unsandboxed shell for owner workers", () => {
  const section = renderWorkerDelegationSection({
    browserAvailable: false,
    codingAvailable: true,
    shell: "host",
    secretsAvailable: false,
    watchAvailable: false,
  });

  assert.match(section, /An unsandboxed shell/);
  assert.match(
    section,
    /run commands as Klein's user in the host home, with access to the host's repositories, dotfiles, installed CLIs, and machine settings/,
  );
  assert.match(section, /can act on this machine through its shell or a coding backend/);
  assert.match(section, /Your own lack of direct access is not evidence that a worker lacks it/);
  assert.match(section, /external accounts and services reachable from it/);
  assert.match(section, /mail, calendar, files, code hosting/);
  assert.match(section, /let the worker determine feasibility/);
  assert.match(section, /discovering or installing a missing CLI/);
  assert.doesNotMatch(section, /host_tools/);
});

test("renders secret guidance without promising values to the model", () => {
  const section = renderWorkerSecretsSection();

  assert.match(section, /secret_request/);
  assert.match(section, /secret_list/);
  assert.match(section, /secret_run/);
  assert.match(section, /secret_delete/);
  assert.match(section, /KLEIN_SECRET_/);
  assert.match(section, /redacts/);
  assert.match(section, /never enter this conversation/);
  assert.doesNotMatch(section, /auth_request/);
});

test("adds the auth prompt guidance only when the tool is available", () => {
  const section = renderWorkerSecretsSection({ authAvailable: true });

  assert.match(section, /auth_request/);
  assert.match(section, /OAuth device flow/);
  assert.match(section, /never appear in the conversation channel/);
  assert.match(section, /direct message/);
});
