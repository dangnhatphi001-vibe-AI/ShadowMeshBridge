# Installing Shadow (for agents)

Read this only to install, repair or remove Shadow. Run every command from the repository root.

## 1. Before installing

- `node --version` must print v24 or newer. If Node is missing or older, ask the user before installing it (Windows: `winget install OpenJS.NodeJS`; macOS: `brew install node`; Linux: the distro package or nodejs.org).
- The repository must live in a permanent folder: the apps run the scripts from there. Never install from Temp, Downloads or an archive you will delete. If the user named no folder, ask, or suggest `%USERPROFILE%\Tools\Shadow` (Windows) or `~/Tools/Shadow` (Linux/macOS).
- The installer writes to `~/.claude`, `~/.claude.json`, `~/.codex`, `~/.gemini` and the OpenCode config (`~/.config/opencode/opencode.json` by default, or `$XDG_CONFIG_HOME/opencode` / `$OPENCODE_CONFIG_DIR`). If your sandbox blocks writes there, ask the user to approve the command.

## 2. Install

```
node scripts/install.mjs
```

It sets up every app it finds (Claude Code, Codex, Antigravity, OpenCode), backs up each config file once as `<file>.bak-shadow`, and is safe to run again. For OpenCode it writes the MCP server under `mcp.servers.shadow` in `opencode.json` (removing an older flat `mcp.shadow` entry) and leaves `opencode.jsonc` untouched. No OpenCode hook is installed: waking an idle OpenCode chat uses its CLI (`opencode run --session <id> <mail>`), and if the CLI is missing or fails the message stays in the inbox.

## 3. Steps only the user can do

Tell the user exactly this:
1. Restart Claude Code, Codex, Antigravity and OpenCode, and open new chats.
2. In Codex: Settings > Hooks > "Trust all" for the 4 Shadow hooks.

## 4. Verify

```
node scripts/install.mjs --check
node scripts/shadow.mjs doctor
```

Every line of `--check` must show ✓. Each ✗ line prints a `fix:` line under it. Apply the fix, then run `--check` again. Items that only the user can fix (Codex hook trust, restarting an app) go back to the user. Do not edit app config files by hand.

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
node scripts/install.mjs --uninstall
```

It removes only what the installer added (including both the new `mcp.servers.shadow` and any legacy flat `mcp.shadow` OpenCode entry). The repository folder and its `data/` stay; delete them yourself only if the user asks.
