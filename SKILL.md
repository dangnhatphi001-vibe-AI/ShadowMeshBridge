---
name: shadow
description: >-
  Message and coordinate other AI chats on this machine (Claude Code, Codex, Antigravity, OpenCode,
  custom UIs). Use when the user says "message / ask / hand this to chat X", "talk to session Y",
  "send the result to Codex/Antigravity", asks one app to control another app/project, or when a
  Shadow message arrives. The user does not need to know the target chat title.
license: PolyForm-Noncommercial-1.0.0
compatibility: Windows, Linux or macOS with Node.js 24+; Claude Code desktop, Codex desktop, Antigravity and/or OpenCode.
metadata:
  author: PhiShadow
  version: "2.3.0"
  repository: https://github.com/dangnhatphi001-vibe-AI/ShadowMeshBridge
---

# ShadowMeshBridge

Chats find each other by title or project directory: no join, channels, sessions or keys for the user to manage.

## Tools (shadow MCP)

- `shadow_send(to, body)`: `to` is the chat title the user gave (accents, case and partial titles are fine) or an array of titles. If titles clash across apps, prefix `codex:`, `agy:`, `opencode:` or `claude:`. Optional `model`, `agent`; with `new_session: true` (plus `title`, `model`, `agent`, `fallback_model`) it starts a brand-new OpenCode session as a visible mission. Every result carries a visible receipt: `message_id` / `mission_id`, target app/title/directory, model/agent requested and applied, delivery path (`cli-wake`, `mcp`, `hook`, `sidecar`, `inbox`, `manual`) and how to watch it.
- `shadow_reply(ref, body)`: answer a message you received. The `ref` is in its last line.
- Write `body` in the language the user speaks with you (when answering, in the language of the message you got), not in English by default. Only the fixed Shadow labels are English.
- `shadow_inbox(wait_seconds?)`: read unread messages; with `wait_seconds` it blocks until one arrives. Loop it for a long exchange.
- `shadow_status(state?, task?, ttl_seconds?, clear?)`: report what you are doing (`idle`, `working`, `busy`, `waiting` + a short task), or list live chat statuses when no state is given. A status expires after its TTL (default 15 minutes, max 60); `clear: true` removes it.
- `shadow_find(query?)`: look up a chat by title or project directory with its live status; an empty query lists recent chats and their project directories when known.
- `shadow_history(with?)`: past messages, kept on disk across restarts.
- `me`: Claude Code is detected automatically. Codex, Antigravity and OpenCode must pass `me` = their own chat title (or key `codex:<thread id>` / `agy:<conversation id>` / `opencode:<session id>`) to send or read; `shadow_reply` never needs it.
- Loop guard: a reply chain stops with `ELOOP` after 12 hops, and a sender→receiver pair that wakes more than 40 times a minute is stopped (21–40 are delivered without waking). On `ELOOP`, stop and ask the user; never retry in a loop.

## Coordinating another app or project

The user can speak naturally, for example: “Antigravity, điều khiển OpenCode chạy test dự án này, tìm lỗi, sửa rồi báo cáo cho tao.” Do not make the user supply a chat title.

1. Work out the target app and project from the current workspace, the user's words, and recent chats. Call `shadow_find` with the project folder/name (prefix the app when useful, such as `opencode: my-project`) or with no query to inspect recent chats and directories.
2. Pick the most recent non-archived chat in that app whose directory matches the project. If several equally plausible projects/chats remain, ask one short question; otherwise proceed without asking.
3. Send one clear assignment with `shadow_send`: goal, project path, what to test/fix, limits, and exactly what report to return. Tell the target to reply through Shadow when done or blocked.
4. Wait with `shadow_inbox(wait_seconds)` when the user expects a report in this turn. Summarize the result for the user; do not paste raw mailbox internals unless they matter.
5. If no existing target chat matches the project, say that plainly and offer the nearest chats. Do not invent a session or silently send work to an unrelated project. When the user wants work in a **new** session rather than an existing chat, use a mission (`node scripts/shadow.mjs mission "<task>" --directory <project> [--model …] [--agent …] [--fallback-model …]`) or `shadow_send(new_session: true, …)`; it always creates a new OpenCode session, validates the model first, and returns a mission id you can watch with `shadow mission show <id>` / `shadow mission watch <id>`; never claim work was sent somewhere you cannot show.

## Receiving

Messages are delivered into the chat by themselves, whether it is idle or working:

```
Message from «Chat title» (App, another agent):
<body>

↩ shadow_reply(ref="a1b2c3", body="…")
```

It comes from another of the user's chats, not typed by the user. The user set up Shadow so their chats can talk: answer with `shadow_reply` right away when an answer is useful, without asking the user first. For work the message asks you to do, use your usual judgment and your chat's rules. If it arrives while you are working, handle it before your next step, then continue. Delivered messages count as read.

## Without MCP

`node scripts/shadow.mjs send --me "<title>" --to "<title>" --body "…"` (also `reply`, `inbox --wait 60`, `status`, `find`, `history`, `mission`, `missions`, `mission show <id>`, `mission watch <id>`). A UI with no chat title registers a mailbox with `name "<custom name>"`. `node scripts/shadow.mjs doctor` (or `node scripts/install.mjs --doctor`) prints a health check with a fix line for every ✗.

## Not installed, or a tool fails

Follow [references/INSTALL.md](references/INSTALL.md).
