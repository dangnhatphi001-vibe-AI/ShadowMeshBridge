# Installing Shadow (for agents)

Read this only to install, repair or remove Shadow. Run every command from the repository root.

## 1. Before installing

- `node --version` must print v24 or newer. If Node is missing or older, ask the user before installing it (Windows: `winget install OpenJS.NodeJS`; macOS: `brew install node`; Linux: the distro package or nodejs.org).
- The repository must live in a permanent folder: the apps run the scripts from there. Never install from Temp, Downloads or an archive you will delete. If the user named no folder, ask, or suggest `%USERPROFILE%\Tools\Shadow` (Windows) or `~/Tools/Shadow` (Linux/macOS).
- The installers write to detected harness configs under the user's home/app-data folders (for example `~/.claude`, `~/.claude.json`, `~/.codex`, `~/.gemini`, `~/.config/opencode/opencode.json` or `$XDG_CONFIG_HOME/opencode`, `~/.cursor/mcp.json`, VS Code/Cline/Roo/Zed/Kilo/Crush/Goose/Kiro/Gemini/Qwen/Copilot/Windsurf configs, and `~/.aider/SHADOW.md`). If your sandbox blocks writes there, ask the user to approve the command. Run `node scripts/shadow.mjs scan` first to see exactly which config files were detected; `scan` and `install --dry-run` write nothing.

## 2. Install

Universal installer for every harness in `references/HARNESSES.md`:

```
node scripts/shadow.mjs scan                    # read-only: detected harnesses, config paths, status
node scripts/shadow.mjs install --dry-run       # read-only: exact files/keys that would change
node scripts/shadow.mjs install --all           # every detected Tier 1/2 harness
node scripts/shadow.mjs install cursor zed      # selected harnesses only
node scripts/shadow.mjs doctor --all            # verify every detected harness
```

Normal installs never need root/admin. `node scripts/shadow.mjs install --system` is only for installing the `shadow` launcher into `/usr/local/bin/shadow` (Windows: `%ProgramData%\ShadowMeshBridge\bin\shadow.cmd`; override with `SHADOW_SYSTEM_BIN`) and never edits any user's harness config. Requires admin/root only if that bin folder is not writable.

Rules the universal installer follows:
- Never runs as root for normal installs; `--system` installs only the launcher.
- Preserves existing keys, comments where the format allows it, formatting style and other MCP servers.
- Backs up each changed file once as `<file>.bak-shadow`; writes are atomic (temp file + rename) and idempotent.
- For vendor formats not documented precisely, reports `manual` with the exact stdio command and writes nothing to that vendor's config.
- `uninstall --all` removes only Shadow entries and skill links created by this installer; `data/`, the repository and `.bak-shadow` backups stay.

Supported harnesses:

| Harness | Mode | Config / action |
|---|---|---|
| Claude Code | Real (Tier 1) | `~/.claude.json`, `~/.claude/settings.json` hooks, skill link |
| Codex | Real (Tier 1) | `~/.codex/config.toml`, `~/.codex/hooks.json`, skill link |
| Antigravity | Real (Tier 1) | `~/.gemini/config/mcp_config.json`, sidecar config/project, skill link |
| OpenCode | Real (Tier 1) | `opencode.json` `mcp.servers.shadow`, skill link; wake via `opencode run --session` |
| Cursor | Real (Tier 2) | `~/.cursor/mcp.json` (`mcpServers`) |
| VS Code + GitHub Copilot | Real (Tier 2) | User `mcp.json` (`servers`) |
| GitHub Copilot CLI | Real (Tier 2) | `~/.copilot/mcp-config.json` (`mcpServers`) |
| Windsurf / Devin Desktop | Real (Tier 2) | `mcp_config.json` (`mcpServers`) |
| Zed | Real (Tier 2) | `settings.json` (`context_servers`) |
| Cline | Real (Tier 2) | `cline_mcp_settings.json` (`mcpServers`) |
| Roo Code | Real (Tier 2) | `.roo/mcp.json` / extension `mcp_settings.json` (`mcpServers`) |
| Kilo Code | Real (Tier 2) | `~/.config/kilo/kilo.jsonc` (`mcp`, OpenCode shape) |
| Gemini CLI | Real (Tier 2) | `~/.gemini/settings.json` (`mcpServers`) |
| Qwen Code | Real (Tier 2) | `~/.qwen/settings.json` (`mcpServers`) |
| Crush | Real (Tier 2) | `~/.config/crush/crush.json` (`mcp`) |
| Goose | Real (Tier 2) | `~/.config/goose/config.yaml` (`extensions`) |
| Kiro | Real (Tier 2) | `~/.kiro/settings/mcp.json` (`mcpServers`) |
| Aider | Instructions only (Tier 3) | `~/.aider/SHADOW.md`; report that live Shadow tools are unavailable (no native MCP) |
| Continue, Kimi Code CLI, Amp, Trae, Augment / Auggie, Factory Droid, Warp, Junie, JetBrains AI Assistant, Android Studio Gemini, Visual Studio, Qoder, CodeBuddy / CodeBuddy Code, Grok Build, Mistral Vibe, Tabnine, Amazon Q Developer, GitLab Duo CLI, Rovo Dev CLI, Devin CLI / Local, OpenHands, Pi / Oh My Pi, Pochi, MiniMax Code, IBM Bob Shell / IDE, Sourcegraph Cody, Baidu Comate, Qwen Lingma | Manual | Report exact stdio MCP command `{"command":"<node>","args":["<repo>/scripts/shadow-mcp.mjs"],"env":{"SHADOW_APP":"<id>"}}`; ask the user to paste it in the harness UI/config. Never guess-write. |

Legacy Tier 1-only installer (still supported):

```
node scripts/install.mjs
```

It sets up every app it finds (Claude Code, Codex, Antigravity, OpenCode), backs up each config file once as `<file>.bak-shadow`, and is safe to run again. For OpenCode it writes the MCP server under `mcp.servers.shadow` in `opencode.json` (removing an older flat `mcp.shadow` entry) and leaves `opencode.jsonc` untouched. No OpenCode hook is installed: waking an idle OpenCode chat uses its CLI (`opencode run --session <id> <mail>`), and if the CLI is missing or fails the message stays in the inbox. The universal installer uses the same OpenCode config path and also preserves JSONC comments.

## 3. Steps only the user can do

Tell the user exactly this:
1. Restart Claude Code, Codex, Antigravity and OpenCode, and open new chats.
2. In Codex: Settings > Hooks > "Trust all" for the 4 Shadow hooks.

## 4. Verify

```
node scripts/install.mjs --check
node scripts/shadow.mjs doctor
node scripts/shadow.mjs doctor --all
```

Every line of `--check` must show ✓. Each ✗ line prints a `fix:` line under it. Apply the fix, then run `--check` or `doctor --all` again. Items that only the user can fix (Codex hook trust, restarting an app, `manual` paste-in commands) go back to the user. Do not edit app config files by hand.

`node scripts/shadow.mjs doctor --all` reports every detected harness, including manual harnesses with their exact paste command and fix line, and exits 1 when a real adapter or Aider check needs attention. `scan` and `doctor --all` are read-only.

If the user asks to steer which model/agent runs an assignment: `shadow_send` and `node scripts/shadow.mjs send` accept optional `--model` and `--agent` (MCP arguments `model` and `agent`). OpenCode passes `--model provider/model#variant` and `--agent <name>` to `opencode run` exactly. Other harnesses report `model_applied: false` / `agent_applied: false` with a reason when the request cannot be honored; `shadow_find` shows the session's model/agent when the store exposes it. Every send returns a visible receipt: `message_id`, target app/title/directory, model/agent requested and applied, delivery path (`cli-wake`, `mcp`, `hook`, `sidecar`, `inbox`, `manual`) and a `watch` command.

For a new task that should run in a **brand-new OpenCode session** (never an old chat), use a mission: `node scripts/shadow.mjs mission "<task>" [--to opencode] [--directory <project>] [--model provider/model#variant] [--agent <name>] [--title "<text>"] [--fallback-model <model>] [--watch]`. The mission directory defaults to the caller's cwd/project (never the ShadowMeshBridge install folder); `--directory` overrides it and is recorded visibly. MCP `shadow_send` accepts `new_session: true`, `directory`, `title`, `model`, `agent` and `fallback_model` with the same receipt and open instructions. Receipts, `mission show` and `mission watch` include plain open instructions: app, project folder name/path, exact chat title and how to find it in the GUI History. `shadow mission open <id>` opens the mission's project folder with the OS opener for OpenCode; since exact-chat deep links are unsupported it reports `opened_chat: false`, says the exact chat was not opened, and prints the exact title to click in History (`supported: false` / exit 1 for other harnesses or a failed opener). Model IDs are validated against `opencode models` before delivery; an invalid model fails with exit code 1 and closest matches (no session starts). `--fallback-model` is used only when validation rejects the primary or the wake fails, and the switch is recorded as a `model-fallback` event. Follow up with `shadow missions`, `shadow mission show <id>`, `shadow mission open <id>` and `shadow mission watch <id>` (or `--watch`). `scan` and `doctor --all` report each harness's capability level (`full-control`, `two-way-messaging`, `instructions-only`) and what cannot be done when the CLI is absent.

`--doctor` (also `node scripts/install.mjs --doctor`) runs the full health check and exits 1 if anything needs attention: Node/platform, MCP handshake, chat stores (including the OpenCode SQLite database), `install --check`, stale presence, stale locks (`agy-deliver.lock`, `claude-watch/*.pid`, `wake.lock`, `codex-busy/*`), `secret.key` size/permissions and recent error logs. Every ✗ prints a `fix:` hint.

Then confirm that chats are visible:

```
node scripts/shadow.mjs find
```

Chats can also set a status the user and other chats can see: `node scripts/shadow.mjs status --me "<title>" --state working --task "…"` (expires after its TTL; `--all` lists live and stale entries).

## 5. If something still fails

- Run `node scripts/shadow.mjs doctor` first and report its output (with the `fix:` lines).
- `data/agy-deliver.log`: Antigravity delivery. A `start` line with `"env_ok":true` means it runs inside Antigravity.
- `data/wake.log`: every delivery to Codex, Antigravity and OpenCode.
- `data/auth.log` and `data/quarantine/`: messages rejected because their HMAC signature did not match (tampered or unreadable). Check `data/secret.key`; restore it from backup if it changed — a new key cannot verify old signed mail. Old unsigned messages remain readable.
- `data/loop.log`: loop-guard events. Replies stop with `ELOOP` after 12 hops; 21–40 wakes from one sender to one receiver in a minute are delivered without waking, the 41st stops with `ELOOP`. The user must decide how to continue; do not retry automatically.
- A message that cannot be delivered stays in the recipient's inbox and is never lost.
- Chat titles come from each app's own store. Claude: `%LOCALAPPDATA%\Claude-Data` + `%APPDATA%\Claude` (Windows), `$XDG_CONFIG_HOME/Claude` + `Claude-Data` (Linux, default `~/.config`), `~/Library/Application Support/Claude` + `Claude-Data` (macOS). Antigravity `language_server` is searched in the usual install locations per OS. OpenCode: `$XDG_DATA_HOME/opencode/opencode.db` (default `~/.local/share/opencode/opencode.db`), with `OPENCODE_DB` / `SHADOW_OPENCODE_DB` and `SHADOW_OPENCODE_*_DIR` overrides. If an app is installed somewhere unusual, set `SHADOW_CLAUDE_DIRS`, `SHADOW_AGY_EXE`, `SHADOW_CODEX_EXE` or `SHADOW_OPENCODE_EXE` in the MCP server env instead of editing code.
- macOS support is CI/unit-tested but not yet live-tested on real hardware; if delivery misbehaves there, report the exact `--check` / `--doctor` output and `data/wake.log`.
- OpenCode delivery was live-tested end-to-end on Linux with OpenCode CLI 2.2.1 / service 2.6.4 on 2026-12-19: `opencode run --session` woke an existing chat, the model replied through `shadow_reply`, and Antigravity delivery/reply also passed on the same machine. Delivery into a busy OpenCode turn is still untested; if `opencode run --session` fails, messages remain in the inbox.

Report the exact `--check` / `--doctor` output to the user.

## Remove

```
node scripts/shadow.mjs uninstall --all          # universal installer (add --dry-run to preview)
node scripts/install.mjs --uninstall             # legacy Tier 1 installer
```

`uninstall --all` removes only Shadow entries, generated Aider instructions and skill links created by this installer (including legacy entries); it stops with a fix line instead of touching corrupt configs. The repository folder, `data/` and `.bak-shadow` backups stay; delete them yourself only if the user asks. A system launcher installed with `--system` is no longer needed after uninstall; the user can delete it manually if desired.
