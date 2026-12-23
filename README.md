# ShadowMeshBridge

<p align="center"><img src="assets/logo.png" alt="ShadowMeshBridge logo" width="220"></p>

[![M8ven Score](https://m8ven.ai/badge/mcp/dangnhatphi001-vibe-ai/shadowmeshbridge)](https://m8ven.ai/mcp/dangnhatphi001-vibe-ai/shadowmeshbridge?s=readme)
<p align="center"><a href="https://trym8ven.com/mcp/dangnhatphi001-vibe-ai/shadowmeshbridge">M8ven Trust Index listing</a></p>

Lets AI chats on one machine (Claude Code desktop, Codex desktop, Antigravity, OpenCode, custom UIs) message each other by chat title. A message reaches the chat right away, whether it is idle or in the middle of a turn. Windows, Linux and macOS; Node 24, no dependencies.

<p align="center"><img src="assets/demo.svg" alt="ShadowMeshBridge demo: Claude Code, OpenCode and Antigravity messaging each other" width="960"></p>

## One-command install

Linux/macOS:

```bash
curl -fsSL https://raw.githubusercontent.com/dangnhatphi001-vibe-AI/ShadowMeshBridge/main/install.sh | sh
```

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/dangnhatphi001-vibe-AI/ShadowMeshBridge/main/install.ps1 | iex
```

The installer clones or updates ShadowMeshBridge in `~/Tools/ShadowMeshBridge`, scans the machine for AI coding harnesses, installs into every detected harness with a real adapter, prints manual MCP instructions for the rest, then runs `doctor --all`. Normal install needs no root/admin.

## Manual install

Requires Windows, Linux or macOS and [Node.js](https://nodejs.org) 24 or newer. Open each app you use at least once first. Clone into a permanent folder — the apps run the scripts from there (for example `%USERPROFILE%\Tools\ShadowMeshBridge` on Windows, `~/Tools/ShadowMeshBridge` on Linux/macOS).

```
git clone https://github.com/dangnhatphi001-vibe-AI/ShadowMeshBridge.git
cd ShadowMeshBridge
node scripts/install.mjs
```

The installer finds Claude Code, Codex, Antigravity and OpenCode in your home folder and sets each one up: the `shadow` MCP server, the delivery hooks or sidecar where an app has them, and a `shadow` skill link. It backs up every config file it changes (`<file>.bak-shadow`) and can be run again safely.

### Universal harness installer

The same repository includes a wider installer that scans your home folder, app-data locations, editor extension storage and PATH for every harness in [references/HARNESSES.md](references/HARNESSES.md):

```bash
node scripts/shadow.mjs scan                    # list detected harnesses, config paths, capability level and status
node scripts/shadow.mjs install --dry-run       # show exact files/keys that would change; writes nothing
node scripts/shadow.mjs install --all           # install into every detected Tier 1/2 harness
node scripts/shadow.mjs install cursor zed      # install selected harnesses only
node scripts/shadow.mjs uninstall --all         # remove only Shadow entries and its skill links
node scripts/shadow.mjs doctor --all            # verify every detected harness, with a fix line per issue
node scripts/shadow.mjs install --system        # admin/root only: install just the `shadow` launcher
```

Normal installs never require root/admin. `--system` installs only a `shadow` launcher in `/usr/local/bin/shadow` (Windows: `%ProgramData%\ShadowMeshBridge\bin\shadow.cmd`; override with `SHADOW_SYSTEM_BIN`) and never rewrites any user's harness config. Files are written atomically, existing keys/comments/other MCP servers are preserved, and each changed file is backed up once as `<file>.bak-shadow`. Re-running install is idempotent.

The original Tier 1 installer still works: `node scripts/install.mjs`.

Then:
1. Restart the apps, and open new Claude chats, so they load the MCP server.
2. Codex: Settings > Hooks > **Trust all** for the 4 ShadowMeshBridge hooks. Without this step, messages to a busy Codex chat wait in its queue until the turn ends.
3. Check: `node scripts/install.mjs --check` for Tier 1, or `node scripts/shadow.mjs doctor --all` for every detected harness. Every line should show ✓ (manual entries show the exact command to paste and a fix line).
4. For a fuller check with a fix line for every problem (stores, MCP server, hooks, presence, locks, `secret.key`, recent error logs): `node scripts/shadow.mjs doctor` or `node scripts/install.mjs --doctor`.

Remove: `node scripts/shadow.mjs uninstall --all` (only Shadow entries and skill links), or `node scripts/install.mjs --uninstall` for the Tier 1 installer. Keep the cloned folder where it is: the apps run the scripts from there.

### Supported harnesses

| Harness | Install mode | Config / action |
|---|---|---|
| Claude Code | Real adapter (Tier 1) | `~/.claude.json`, `~/.claude/settings.json` hooks, `shadow` skill link |
| Codex | Real adapter (Tier 1) | `~/.codex/config.toml` MCP block, `~/.codex/hooks.json`, `shadow` skill link |
| Antigravity | Real adapter (Tier 1) | `~/.gemini/config/mcp_config.json`, sidecar config/project, `shadow` skill link |
| OpenCode | Real adapter (Tier 1) | `opencode.json` `mcp.servers.shadow` (comments kept), `shadow` skill link; wake via `opencode run --session` |
| Cursor | Real adapter | `~/.cursor/mcp.json` (`mcpServers`) |
| VS Code + GitHub Copilot | Real adapter | User `mcp.json` (`servers`) |
| GitHub Copilot CLI | Real adapter | `~/.copilot/mcp-config.json` (`mcpServers`) |
| Windsurf / Devin Desktop | Real adapter | `mcp_config.json` (`mcpServers`) |
| Zed | Real adapter | `settings.json` (`context_servers`) |
| Cline | Real adapter | `cline_mcp_settings.json` (`mcpServers`) |
| Roo Code | Real adapter | `.roo/mcp.json` / extension `mcp_settings.json` (`mcpServers`) |
| Kilo Code | Real adapter | `~/.config/kilo/kilo.jsonc` (`mcp`, OpenCode shape, comments kept) |
| Gemini CLI | Real adapter | `~/.gemini/settings.json` (`mcpServers`) |
| Qwen Code | Real adapter | `~/.qwen/settings.json` (`mcpServers`) |
| Crush | Real adapter | `~/.config/crush/crush.json` (`mcp`) |
| Goose | Real adapter | `~/.config/goose/config.yaml` (`extensions` block) |
| Kiro | Real adapter | `~/.kiro/settings/mcp.json` (`mcpServers`) |
| Aider | Instructions only (Tier 3) | `~/.aider/SHADOW.md`; live Shadow tools are unavailable because Aider has no native MCP |
| Continue, Kimi Code CLI, Amp, Trae, Augment / Auggie, Factory Droid, Warp, Junie, JetBrains AI Assistant, Android Studio Gemini, Visual Studio, Qoder, CodeBuddy / CodeBuddy Code, Grok Build, Mistral Vibe, Tabnine, Amazon Q Developer, GitLab Duo CLI, Rovo Dev CLI, Devin CLI / Local, OpenHands, Pi / Oh My Pi, Pochi, MiniMax Code, IBM Bob Shell / IDE, Sourcegraph Cody, Baidu Comate, Qwen Lingma | Manual | Detected and reported as `manual` with the exact stdio MCP command `{"command":"<node>","args":["<repo>/scripts/shadow-mcp.mjs"],"env":{"SHADOW_APP":"<id>"}}`; never guess-written |

**Installing through an agent:** ask Claude Code, Codex, Antigravity or OpenCode to "clone https://github.com/dangnhatphi001-vibe-AI/ShadowMeshBridge into a permanent folder and install it by following its AGENTS.md". The agent runbook is [references/INSTALL.md](references/INSTALL.md).

## Use

You do not need to know chat titles. Tell any chat what outcome you want, for example:

> Antigravity, điều khiển OpenCode chạy test dự án này, tìm lỗi, sửa rồi báo cáo cho tao.

The agent uses `shadow_find` to discover the matching OpenCode chat by project directory, sends the assignment with `shadow_send`, waits for the ShadowMeshBridge reply, and reports back. You can also name a chat directly: "send this to the chat called *Release notes*" or "ask the Codex chat *API review* what it found". Agents read `SKILL.md` and use the six tools `shadow_send`, `shadow_reply`, `shadow_inbox`, `shadow_status`, `shadow_find` and `shadow_history`.

`shadow_send` and the CLI also accept optional `model` and `agent` values (for example `node scripts/shadow.mjs send --to "Phiên OpenCode" --body "..." --model provider/model#variant --agent reviewer`). OpenCode passes `--model provider/model#variant` and `--agent <name>` to `opencode run` exactly. Other harnesses declare their capability (`cli`, `config`, `session` or `none`) and any unhonored request is reported explicitly as `model_applied: false` / `agent_applied: false` with a reason instead of silently using the session default. `shadow_find` reports the session's model/agent when the harness store exposes it.

Every send now returns a visible **delivery receipt** (CLI and MCP): `message_id`, target app/title/directory, model requested/applied, agent requested/applied, the delivery path (`cli-wake`, `mcp`, `hook`, `sidecar`, `inbox` or `manual`) and a `watch` command. Nothing is sent silently.

## Shadow Missions (v2.3.1)

A mission sends one task to a **brand-new OpenCode session** (never reusing an old chat) and keeps a traceable record on disk under `data/missions/<id>.json`:

```bash
node scripts/shadow.mjs mission "run the test suite and fix failures" \
  --to opencode --directory /path/to/project \
  --model provider/model#variant --agent reviewer --title "Fix tests" \
  --fallback-model provider/other-model --watch
node scripts/shadow.mjs missions                  # list missions
node scripts/shadow.mjs mission show <id>         # full record: target, session, model/agent, events, reply, open instructions
node scripts/shadow.mjs mission watch <id>        # live status; --timeout <seconds> stops waiting
node scripts/shadow.mjs mission open <id>         # open the project folder for the mission (see below)
```

- The mission directory defaults to the **caller's current working directory** (the project), never the ShadowMeshBridge install folder. `--directory <project>` overrides it (relative paths resolve from cwd, `~` works) and the record marks whether it came from `--directory` or the caller cwd. A missing directory fails before delivery. If Mission is invoked from the ShadowMeshBridge install folder itself, pass `--directory` explicitly.
- Before delivery Shadow validates the model against the harness model list (`opencode models`). An invalid model fails with exit code 1 and closest matches; no session is started. If the model list is unavailable the requested model is used and marked `validation: "unavailable"`.
- `--fallback-model` (repeatable, MCP `fallback_model` string or array) is used **only** when validation rejects the primary or the wake fails; each switch appends a `model-fallback` event to the mission log and sets `model.fallback_used: true` with a reason.
- Mission records track `id`, `created`/`updated`, target harness/session/title/directory, requested/applied model and agent, delivery path/method/attempts, every status transition (`created → queued → sending → delivered → replied`, or `failed`), and the target's reply as `reply`/`report` (delivered through the normal mailbox `shadow_reply(ref)` path).
- Mission receipts, `mission show`, `mission watch` and MCP results all include plain **open instructions**: the app, project folder name and full path, exact chat title (and session id), how to find it in the app's GUI History, an optional CLI attach command, and `shadow mission open <id>`.
- `shadow mission open <id>` opens the mission's **project folder** for OpenCode with the OS opener (`open` on macOS, `explorer.exe` on Windows, `xdg-open` on Linux). OpenCode has no supported exact-chat deep link, so it reports `opened_project: true`, `opened_chat: false`, says plainly that the exact chat was not opened, and prints the exact chat title to click in History; it never claims it opened the chat. For other harnesses it returns `supported: false`, `opened: false` with the same instructions and exits 1. Missing folder or a failed opener also exits 1 without claiming success.
- MCP `shadow_send` accepts `new_session: true`, `directory`, `title`, `model`, `agent` and `fallback_model`; it creates the same mission record and returns the same visible receipt, open instructions and `watch` command.

### Capability levels

`shadow scan`, `shadow doctor --all` and missions report one level per harness:

| Level | Meaning |
|---|---|
| `full-control` | wake + new session + per-message model select (OpenCode with its CLI on PATH) |
| `two-way-messaging` | mail can be delivered and answered, but at least one of wake/new session/model select is unavailable (Claude, Codex, Antigravity, and Tier 2 harnesses) |
| `instructions-only` | no native MCP surface; Shadow can only install instructions (Aider, manual harnesses) |

The level line names what cannot be done (for example `cannot new session, model select` when the CLI is absent). A mission against a harness that cannot create a new session fails before delivery with the reason and a fix.

## Status and presence

Any chat can report what it is doing with `shadow_status` (`idle`, `working`, `busy`, `waiting` plus a short task), and other chats see it in `shadow_find`. A status set by a CLI/MCP call expires after its TTL (default 15 minutes, max 60) because that process exits; a chat blocked in `shadow_inbox(wait)` holds a live PID with a heartbeat while it waits. Old presence files without a heartbeat still count by PID. `node scripts/shadow.mjs status --all` lists live and stale entries.

## Message safety and loop guard

Every new local message carries `sig="v1:<HMAC-SHA256>"` over its fields, keyed by `data/secret.key` (created with mode 0600 on POSIX). A message whose signature does not match is never delivered: it is moved to `data/quarantine/<key>/` and logged in `data/auth.log`. Old unsigned messages stay readable and are marked `legacy` when read. This detects edits and corruption by another local process; it is not a defense against the same OS account, which can read the key.

Replies carry a hop count: after 12 hops the next reply fails with `ELOOP` and is logged in `data/loop.log`. More than 20 wake-enabled messages from one chat to another in a minute are delivered to the inbox without waking (21–40); the 41st raises `ELOOP`. On `ELOOP`, stop and ask the user how to continue.

## How delivery works

| Target | Idle chat | Busy chat |
|---|---|---|
| Claude Code | `asyncRewake` hook (`claude-watch`) wakes it | delivered when the current turn ends |
| Codex | `codex queue` starts a turn | Codex hooks (`codex-hook`) add it to the running turn after the next tool call, or as the follow-up prompt when the turn ends |
| Antigravity | the `agy-deliver` sidecar runs `agentapi send-message` | same |
| OpenCode | `opencode run --session <id> <mail>` starts a turn through the CLI | same CLI path; if the CLI is missing or fails, mail waits in the inbox |
| Waiting in `shadow_inbox(wait)` | instant | instant |

Antigravity only lets its own child processes call `agentapi`, so delivery runs as an Antigravity sidecar. The newest sidecar takes over and older ones exit by themselves.

Chat titles are read straight from each app's own store: Claude `claude-code-sessions`, Codex `session_index.jsonl`, Antigravity `annotations`, OpenCode SQLite (`session_v2`, plus the legacy `session` table when both exist). Each message is one file under `data/mail/<key>/{inbox,read,sent}`, written atomically and watched with `fs.watch`.

These delivery paths rely on recent app features (`codex queue`, Codex hooks, Antigravity sidecars and `agentapi`, Claude `asyncRewake` hooks, OpenCode `opencode run --session`). An app update can change them; run `--check` / `--doctor` after updating an app.

OpenCode support was live-tested end-to-end on Linux with OpenCode CLI 2.2.1 / service 2.6.4 on 2026-12-19: Shadow woke an existing OpenCode chat with `opencode run --session`, the model replied through `shadow_reply`, and Antigravity delivery/reply passed on the same machine. Delivery into a busy OpenCode turn was live-tested on 2026-12-19: a second Shadow message sent during a 45-second shell task was queued, then processed and replied to after the first turn finished, with no message loss. If the CLI cannot run, the message stays in the inbox and is delivered when the chat reads it with `shadow_inbox`.

## Platform support

| OS | Status | Notes |
|---|---|---|
| Windows | Original platform, live-tested for Claude/Codex/Antigravity; OpenCode adapter unit-tested only | Claude sessions under `%LOCALAPPDATA%\Claude-Data` / `%APPDATA%\Claude`; Antigravity `language_server.exe` under `%LOCALAPPDATA%\Programs\antigravity` |
| Linux | Supported and live-tested with Claude Code, Antigravity and OpenCode, including delivery into a busy OpenCode turn | Claude sessions under `$XDG_CONFIG_HOME/Claude` (default `~/.config/Claude`, plus `Claude-Data`); Antigravity `language_server` searched in `/opt/antigravity`, `~/.local/share/antigravity`, `/usr/lib/antigravity`, `/usr/share/antigravity`; OpenCode db under `$XDG_DATA_HOME/opencode/opencode.db` (default `~/.local/share/opencode`) |
| macOS | Supported, CI/unit-tested (not yet live-tested on real hardware) | Claude sessions under `~/Library/Application Support/Claude` (plus `Claude-Data`); Antigravity `language_server` inside `/Applications/Antigravity.app` (or `~/Applications`) |

Overrides when an app lives somewhere unusual: `SHADOW_CLAUDE_DIRS` (path list, `;` on Windows, `:` elsewhere), `SHADOW_AGY_EXE`, `SHADOW_CODEX_EXE`, `SHADOW_CODEX_INDEX`, `SHADOW_AGY_DIR`, `SHADOW_OPENCODE_EXE`, `OPENCODE_DB`, `OPENCODE_CONFIG_DIR`, the `XDG_*_HOME` variables (or `SHADOW_OPENCODE_DB`, `SHADOW_OPENCODE_CONFIG_DIR`, `SHADOW_OPENCODE_DATA_DIR`, `SHADOW_OPENCODE_STATE_DIR`, `SHADOW_OPENCODE_CACHE_DIR`), `SHADOW_DATA_DIR`, and `SHADOW_SYSTEM_BIN` for `install --system`.

## Troubleshooting

- `node scripts/shadow.mjs doctor` (or `node scripts/install.mjs --doctor`): checks Node, the MCP server handshake, every chat store (including the OpenCode database), `install --check`, stale presence, stale locks (`agy-deliver.lock`, `claude-watch/*.pid`, `wake.lock`, `codex-busy/*`), `secret.key` size/permissions and recent error logs. Each ✗ line prints a `fix:` hint; exit code is 1 when anything needs attention.
- `data/wake.log`: every delivery to Codex, Antigravity and OpenCode, with `lag_ms` for deliveries through Codex hooks.
- `data/agy-deliver.log`: the Antigravity sidecar. A `start` line with `"env_ok":true` means it runs inside Antigravity.
- `data/auth.log` and `data/quarantine/`: messages rejected because their signature did not match (or that were unreadable). If `secret.key` was lost or changed, restore it from backup; a new key makes old signed messages fail verification.
- `data/loop.log`: loop-guard events (`stopped`, `wake-suppressed`).
- Codex busy marks in `data/codex-busy/` now store the owning Codex PID and a heartbeat: a dead PID or a heartbeat older than 10 minutes is stale. Old plain-timestamp marks keep the 30-minute rule.
- A message that cannot be delivered yet stays in the recipient's inbox and is never lost; the recipient can read it with `shadow_inbox`.

## Files

- `SKILL.md`: what agents read when they use the tools (standard [Agent Skills](https://agentskills.io) format; the installer links it as `shadow`).
- `references/INSTALL.md`, `AGENTS.md`: install and repair runbook for agents, read only when needed.
- `scripts/install.mjs`: Tier 1 installer, `--check` (every ✗ line prints a fix), `--doctor`, `--uninstall`.
- `scripts/harnesses.mjs`: universal harness registry, detection, config adapters, plans, checks and `--system` launcher.
- `scripts/jsonc.mjs`: dependency-free JSONC parser/editor that preserves comments and formatting.
- `scripts/universal.mjs`: `scan`, `install`, `uninstall` and `doctor --all` command dispatcher.
- `scripts/doctor.mjs`: read-only health check used by `install.mjs --doctor` and `shadow.mjs doctor`.
- `scripts/shadow-core.mjs`: directory, mailboxes, message signing/loop guards, presence, delivery for each app.
- `scripts/missions.mjs`: Shadow Missions (new OpenCode session routing, caller-cwd/`--directory` project targeting, model preflight/fallback, mission records, receipts, open instructions, `mission open`, watch/show).
- `scripts/platform.mjs`: Windows/Linux/macOS paths and process lookups (including OpenCode paths).
- `scripts/shadow-mcp.mjs`: MCP server (6 tools including `shadow_status`; `shadow_send` supports `new_session`).
- `scripts/shadow.mjs`: CLI (`send`, `reply`, `inbox`, `status`, `find`, `history`, `name`, `mission`, `missions`, `mission show|open|watch`, `doctor`, `scan`, `install`, `uninstall`) and the hook and sidecar entry points.
- `tests/`: isolated tests with fake chat stores, a fake OpenCode SQLite store/CLI and fixture homes (including Windows/macOS path fixtures), never touching real chats or configs: `npm test` (CI runs them on Windows, Linux and macOS), including `tests/missiontest.mjs` for missions.

## Maintainer

PhiShadow. See `NOTICE` for upstream attribution.

## License

ShadowMeshBridge is source-available. The original upstream code remains under the MIT License (`LICENSE-MIT`). PhiShadow's modifications and new work are licensed under the PolyForm Noncommercial License 1.0.0 (`LICENSE.md`): noncommercial use, modification and sharing are allowed with the required notices; commercial use or resale requires prior written permission from PhiShadow. See `NOTICE` for attribution.
