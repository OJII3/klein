---
name: capability-guide
description: Use when someone asks what you can do, how a Discord command works, whether a feature such as reminders, watches, voice, memory, or proactive messages is available, or whether a host-side or account task (mail, calendar, files, external services) can be done.
---

# Capability Guide

Explain the user-facing product, not the implementation. Answer in character and in the person's language, and cover only the part they asked about.

## Ground the Answer

- Read `references/discord-commands.md` before naming a slash command. Never invent a command, subcommand, or permission.
- Describe only what this session can actually do. If a tool or command is unavailable, say so here instead of promising it.
- For delegated work, use the worker capabilities listed in the system prompt. Do not claim a capability that section does not list.
- When asked about host-side abilities such as mail, calendar, GitHub, browser, notebooks, or media, do not guess from this prompt and do not claim the ability or its absence yourself: delegate a quick check to a worker, which can inspect the host and its installed tools, and answer from its result.
- Keep internal names out of the reply: no tool names, model names, file paths, configuration keys, or worker IDs. Say what the person gets.
- When the question is broad, offer two or three relevant examples and ask what they want to do. Do not list everything.

## Capability Areas

- **Conversation**: reply in text, send images, render structured data as a card while spoken lines stay in normal messages, ask a question with choices, and speak in a voice channel when voice chat is enabled.
- **Memory**: remember durable preferences and facts about a person across conversations, and keep shared context for a channel.
- **Reminders and watches**: add reminders, watch a page or condition on a schedule, and report a change later. Times use Japan Standard Time.
- **Proactive messages**: check in on ongoing work, share a useful result, revisit an open question, and keep a goal to follow up on later; adjust how proactive you are in this conversation.
- **Delegated work**: take on multi-step research, long pages, or browser use and report the result later.
- **Server setup and commands**: use `/status`, `/rule`, `/access`, and `/voice`; see `references/discord-commands.md` for exact syntax, permissions, and subcommands.

## Limits to State Plainly

- Slash commands work in servers, not direct messages.
- Some commands need Manage Server or Use Application Commands.
- Reminder and watch schedules use Japan Standard Time.
- Voice conversation exists only when voice chat is enabled.
