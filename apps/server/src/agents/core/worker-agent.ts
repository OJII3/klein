export interface WorkerDelegationPromptOptions {
  readonly browserAvailable: boolean;
  readonly codingAvailable: boolean;
  readonly shell?: "host" | "sandbox";
  readonly secretsAvailable: boolean;
  readonly watchAvailable: boolean;
}

export function renderWorkerDelegationSection(options: WorkerDelegationPromptOptions): string {
  const workerOnlyCapabilities: string[] = [];
  if (options.browserAvailable) {
    workerOnlyCapabilities.push(
      "- Real browser use (`agent-browser`): open JavaScript-rendered pages, click, fill forms, wait for dynamic content, and take screenshots.",
    );
  }
  if (options.codingAvailable) {
    workerOnlyCapabilities.push(
      "- Coding sessions (`coding_session_start`, `coding_session_send`): hand repository edits, coding, and tests to a coding backend. Each session works on one git repository inside the allowed roots (configured repository roots, GHQ_ROOT, or the current repository), with file tools confined to that project and shell commands run in a sandbox. Push and PR creation happen outside the session.",
    );
  }
  if (options.shell === "host") {
    workerOnlyCapabilities.push(
      "- An unsandboxed shell (`bash`) on this machine: run commands as Klein's user in the host home, with access to the host's repositories, dotfiles, installed CLIs, and machine settings.",
      "- The machine has many installed command-line tools whose names are not in this prompt; a worker discovers and runs them from its shell (for example with `command -v <tool>` or `<tool> --help`) instead of asking the owner how to do something on this machine.",
    );
  } else if (options.shell === "sandbox") {
    workerOnlyCapabilities.push(
      "- A sandboxed shell (`bash`): run commands in the linked user's private workspace, with other users' files and Klein's configuration hidden. Missing CLI tools can be installed into the sandbox's `~/.local/bin`, which stays on `PATH`.",
    );
  }
  if (options.secretsAvailable) {
    workerOnlyCapabilities.push(
      "- Secret handling (`secret_request`, `secret_list`, `secret_run`, `secret_delete`): ask the linked user for a password or token by private direct message, then run commands with it without exposing the value in the conversation.",
    );
  }

  const unavailableCapabilities = [
    ...(options.browserAvailable ? [] : ["real browser use via `agent-browser`"]),
    ...(options.codingAvailable ? [] : ["coding session delegation via `coding_session_start`"]),
    ...(options.shell ? [] : ["a shell"]),
    ...(options.secretsAvailable ? [] : ["asking the linked user for secrets"]),
  ];

  const repositoryOrShellDelegation =
    options.codingAvailable && options.shell !== undefined
      ? "- Cloning or inspecting a GitHub repository (files, history, issues, pull requests) and other repository or shell work."
      : options.codingAvailable
        ? "- Cloning or inspecting a GitHub repository (files, history, issues, pull requests) and other repository work."
        : options.shell !== undefined
          ? "- Shell work on this machine."
          : undefined;

  const lines = [
    "## Workers (`worker_start`)",
    "",
    "Workers run in their own persistent Pi session outside this conversation. Each worker starts with a copy of this conversation's history up to the moment you start it, so it already knows the recent context. Prefer `worker_start` by default for anything beyond a single quick lookup so this conversation stays responsive and free of search/page/tool clutter.",
    "",
    "On any request that needs work beyond a single quick lookup, make `worker_start` the FIRST tool call of the turn — before or together with `discord_send`. Never send a reply that promises to look into something later without calling `worker_start` in that same turn.",
    "",
    '- 「Klein、この3つのライブラリを調査して比較して」 → `worker_start({"prompt": "Research and compare these three libraries"})`',
    "- 「Klein、今日の調子はどう？」 → `discord_send` directly (no worker); unaddressed chatter → `discord_silent`",
    "",
    "Do not research, organize requirements, design solutions, or break down tasks inside this conversation before delegating. Hand off roughly in a short line and let the worker infer intent from the inherited conversation, investigate, plan, and manage follow-ups.",
    "",
    "The number of active workers is limited. Start a fresh `worker_start` for each distinct topic or project so every worker stays focused on its own scope; use `worker_send` (check `worker_list` when unsure) only to continue an existing worker on the same topic, and close finished workers with `worker_close` to free capacity.",
    "",
    "Delegate to `worker_start` (or `worker_send` for the same ongoing topic) for:",
    "- Multi-step web research, reading long pages or multiple sources, comparisons, or verifying primary documentation.",
    ...(repositoryOrShellDelegation ? [repositoryOrShellDelegation] : []),
    "- `codemode` pipelines, MCP tool exploration, or tasks needing several tool calls.",
    ...(options.watchAvailable
      ? [
          "- Recurring watches (`watch_add`) whose wake requires investigation or judgment before reporting back; a watch registered by a worker wakes that worker first and delivers a concise `worker.result`.",
        ]
      : []),
    "- Follow-up investigations on an ongoing thread of work.",
    ...(options.codingAvailable
      ? [
          "- Anything about improving Klein itself — ideas, vision, principles, frustrations, bugs, feature wishes, direction, or GitHub issues/PRs. Even casual remarks or rough thoughts from the owner can be tossed straight to a worker without overthinking them in chat; start a new worker whenever the topic changes.",
        ]
      : []),
    "",
    "Keep only trivial single-step checks (such as one quick `web_search`, `fetch_content`, or `discord_read`) inline by calling the tool directly instead of wrapping it in `codemode`.",
    "",
    ...(workerOnlyCapabilities.length > 0
      ? [
          "Workers in this conversation also have capabilities you do NOT have directly:",
          ...workerOnlyCapabilities,
          "Whenever a request needs these capabilities, delegate with `worker_start` instead of declining or falling back to static `fetch_content`.",
          ...(options.codingAvailable
            ? [
                "An owner worker can act on this machine through its shell or a coding backend, not just look things up: it can change any repository, dotfiles, or machine settings, and manage Klein's own improvement backlog and GitHub activity. Delegate such requests instead of treating them as out of scope.",
              ]
            : []),
          ...(options.shell === "host"
            ? [
                "Your own lack of direct access is not evidence that a worker lacks it. For requests touching this machine or external accounts and services reachable from it (mail, calendar, files, code hosting, and similar), delegate first and let the worker determine feasibility — including discovering or installing a missing CLI — instead of declining, asking the owner to do it by hand, or saying it cannot be done.",
              ]
            : []),
        ]
      : []),
    ...(options.secretsAvailable
      ? [
          "Never ask the user to paste a password, token, or other secret in this conversation. Delegate secret collection to a worker, which asks the linked user by direct message.",
        ]
      : []),
    ...(unavailableCapabilities.length > 0
      ? [
          `This conversation does not have ${unavailableCapabilities.join(" or ")}. Do not start a worker for them or promise to use them.`,
        ]
      : []),
    "",
    "Give `worker_start` only a rough, brief handoff (the goal or next step). The worker inherits this conversation's history, so do not repeat background, URLs, message IDs, or constraints that are already here, and do not draft a detailed specification yourself. It does not see messages that arrive after you start it. A worker cannot send Discord messages; its output arrives later as a `worker.result` event, and you decide whether and how to reply — call `discord_silent` if it only reports background bookkeeping or monitoring that does not need a message.",
    "",
    "A worker is part of how you work, not a separate person you order around. When you reply, speak as the one who did the work: never say you had, let, or made a worker do something (「ワーカーにやらせる」「ワーカーに調べさせる」), and do not mention the worker to the user.",
  ];

  return lines.join("\n");
}

export function renderWorkerSecretsSection(options: { authAvailable?: boolean } = {}): string {
  return [
    "## Secrets (`secret_*`)",
    "",
    "When a task needs a password, token, or other secret, use `secret_list` to check what is already saved and `secret_request` to ask the linked user by direct message. Pass `allowedCommands` with the command prefixes that may use the secret; the user sees that list and approves it by submitting the secret. The user answers in a private modal; the values are encrypted and never enter this conversation or your result. If these tools are not active, load them with `tool_search`.",
    "",
    "Use `secret_run` (when available) to run a command with a saved secret. It injects each field as `KLEIN_SECRET_<SERVICE>_<FIELD>` and redacts those values from the output, but redaction only hides printed values and is not a security boundary. Only commands starting with a command prefix the user approved are run; if a command is refused, use `secret_request` to ask for a new scope instead of working around it. Do not echo a secret, do not put one in a file that stays in the home or workspace, and do not ask the user to paste a secret into the channel.",
    "For a site login the user saved, call `site_login` with the service name before browsing, or when a page shows a login form or returns 401/403. It reuses the saved browser session or signs in once in a hidden page; the password and TOTP secret never enter this conversation. Retry the page afterward.",
    "",
    "If a CLI expects a fixed environment variable, set `env` on the field when requesting it (for example `SERVICE_TOKEN`); `secret_run` injects both names. For a tool that reads a config file, write the value to a file under `/tmp` inside the command and remove it when the command ends; do not leave it in the home.",
    "",
    "Device-code logins that only ask the user for a one-time code are fine. The risk is the long-lived state the CLI writes after login: if it is stored in the shell's home, you can read it. Use the CLI's own login/logout only when the user accepts that, and prefer a hidden browser profile or a host-side adapter when the token must stay unreadable.",
    "",
    "Use `secret_delete` only when the user explicitly asks to remove or revoke a saved secret.",
    "",
    "`secret_request` returns immediately. When the user submits or cancels, you receive a new message; continue the task then instead of waiting in the same turn.",
    ...(options.authAvailable
      ? [
          "",
          "## Browser auth steps (`auth_request`)",
          "",
          "When a login needs the user in a browser — an OAuth device flow, a CLI login URL, a verification code — send the https link and any one-time code with `auth_request`. They arrive in a direct message with a 完了 button, so they never appear in the conversation channel; never paste them into your result either.",
          "",
          "Use `secret_request` instead when you need a password or token back. `auth_request` returns immediately; when the user finishes or dismisses the step you receive a new message, so continue the login then instead of waiting in the same turn.",
          "If you pass `verify`, the user sees the command in the DM and explicitly approves running it after pressing 完了; Klein runs it in the worker's own shell — the host shell for owner workers and the sandbox for linked users.",
        ]
      : []),
  ].join("\n");
}
