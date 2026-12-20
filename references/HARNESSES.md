# Harness registry

ShadowMeshBridge should be installable into every local AI coding harness that can run a stdio MCP server. A harness here means an AI code editor, IDE extension, desktop coding app, or terminal coding agent.

The universal installer must scan the current user's home directory and PATH first. It must not require root for normal per-user installs. Root/admin is only for an explicit `--system` mode that installs a `shadow` command into a system bin directory; it must never rewrite other users' harness configs unless explicitly requested.

## Tier 1: native ShadowMeshBridge adapters already implemented

| Harness | Detection | MCP config | Notes |
|---|---|---|---|
| Claude Code | `~/.claude`, `~/.claude.json`, `claude` | `~/.claude.json` / settings | Hooks + skill |
| Codex | `~/.codex`, `codex` | `~/.codex/config.toml` | Hooks + skill |
| Antigravity | `~/.gemini/antigravity`, app install paths | Antigravity MCP config | Sidecar delivery |
| OpenCode | `~/.config/opencode`, `opencode` | `opencode.json/jsonc` | Wake via CLI; full-control: new-session missions, model/agent select |

## Tier 2: MCP config adapters to add

| Harness | Typical detection | Typical MCP config |
|---|---|---|
| Cursor | `~/.cursor`, `cursor` | `~/.cursor/mcp.json` (`mcpServers`) |
| VS Code + GitHub Copilot | `~/.config/Code`, `code` | User `mcp.json` (`servers`) |
| GitHub Copilot CLI | `~/.copilot`, `copilot` | `~/.copilot/mcp-config.json` (`mcpServers`) |
| Windsurf / Devin Desktop | `~/.codeium/windsurf`, `~/.devin` | `mcp_config.json` (`mcpServers`) |
| Zed | `~/.config/zed`, `zed` | `settings.json` (`context_servers`) |
| Cline | `~/.cline`, VS Code extension storage | `cline_mcp_settings.json` (`mcpServers`) |
| Roo Code | VS Code extension storage, `.roo` | `mcp_settings.json` / `.roo/mcp.json` (`mcpServers`) |
| Kilo Code | `~/.config/kilo`, `kilo` | `kilo.jsonc` (`mcp`, OpenCode shape) |
| Continue | `~/.continue` | `~/.continue/mcpServers/*.yaml|json` |
| Gemini CLI | `~/.gemini`, `gemini` | `~/.gemini/settings.json` (`mcpServers`) |
| Qwen Code | `~/.qwen`, `qwen` | `~/.qwen/settings.json` (`mcpServers`) |
| Kimi Code CLI | `~/.kimi`, `kimi` | vendor MCP config |
| Crush | `~/.config/crush`, `crush` | `crush.json` (`mcp`) |
| Goose | `~/.config/goose`, `goose` | `config.yaml` (`extensions`) |
| Amp | `~/.config/amp`, `amp` | vendor MCP config |
| Kiro | `~/.kiro`, `kiro` | `~/.kiro/settings/mcp.json` (`mcpServers`) |
| Trae | Trae app data | vendor MCP config/UI |
| Augment / Auggie | `~/.augment`, `auggie` | vendor MCP config |
| Factory Droid | `~/.factory`, `droid` | vendor MCP config |
| Warp | Warp app data, `warp` | vendor MCP config |
| Junie | JetBrains data, `junie` | vendor MCP config |
| JetBrains AI Assistant | JetBrains IDE data | IDE MCP settings |
| Android Studio Gemini | Android Studio data | IDE MCP settings |
| Visual Studio | Visual Studio data (Windows) | `~/.mcp.json` |
| Qoder | `~/.qoder`, `qoder` | vendor MCP config |
| CodeBuddy / CodeBuddy Code | `~/.codebuddy` | vendor MCP config |
| Grok Build | `~/.grok`, `grok` | vendor MCP config |
| Mistral Vibe | `~/.vibe`, `vibe` | vendor MCP config |
| Tabnine | Tabnine app/extension data | vendor MCP config |
| Amazon Q Developer | `~/.aws/amazonq` | vendor MCP config |
| GitLab Duo CLI | `~/.gitlab`, `glab` | vendor MCP config |
| Rovo Dev CLI | Atlassian CLI data | vendor MCP config |
| Devin CLI / Local | `~/.devin`, `devin` | vendor MCP config |
| OpenHands | `~/.openhands`, `openhands` | vendor MCP config |
| Pi / Oh My Pi | `~/.pi`, `pi`, `omp` | vendor MCP config |
| Pochi | `~/.pochi`, `pochi` | vendor MCP config |
| MiniMax Code | MiniMax app/CLI data | vendor MCP config |
| IBM Bob Shell / IDE | Bob app/CLI data | vendor MCP config |
| Sourcegraph Cody | VS Code/JetBrains extension data | vendor MCP config |
| Baidu Comate | Comate app/extension data | vendor MCP config |
| Qwen Lingma | Lingma extension data | vendor MCP config |

## Tier 3: no native MCP

| Harness | Handling |
|---|---|
| Aider | No native MCP. Install skill/instructions only; report clearly that live Shadow tools are unavailable until Aider supports MCP or a wrapper is added. |

## Installer contract

Commands to implement:

```bash
shadow scan                 # list detected harnesses, config paths, current Shadow status
shadow install --all        # install into every detected Tier 1/2 harness
shadow install cursor zed   # install selected harnesses
shadow install --dry-run    # show exact files/keys that would change
shadow uninstall --all      # remove only Shadow entries
shadow doctor --all         # verify every detected harness
shadow install --system     # optional admin/root: install `shadow` command system-wide only
```

Rules:

- Detect by config directory, app data, extension storage and PATH; never by guessing from a process name alone.
- Back up every changed file as `<file>.bak-shadow` before writing.
- Preserve unknown keys, comments where the format allows it, formatting style and other MCP servers.
- Idempotent: running install twice produces no duplicate entries and no second backup overwrite of the pristine file.
- Atomic writes: write temp file in same directory, fsync where practical, rename.
- Never run as root to edit a normal user's home. If `--system` is used, only install the launcher/command; per-user harness config remains per-user.
- Unknown or unverified harness config format: report `manual` with the exact stdio command to paste; do not corrupt config by guessing.
- Every adapter needs unit tests with fixture homes for Windows, Linux and macOS path shapes.

## Model and agent selection

Routing a message is not enough: the sender must be able to request the model/agent that should execute the work when the harness supports it.

- `shadow_send` and the CLI accept optional `model` and `agent` fields.
- OpenCode wake supports `--model provider/model#variant` and `--agent <name>`; pass them through exactly.
- Other harnesses declare capability in their adapter: `model: cli|config|session|none`, `agent: cli|config|session|none`.
- If a requested model/agent cannot be honored, delivery must say so explicitly (`model_applied: false`, reason) instead of silently running the session default.
- `shadow_find` should report the session's current model/agent when the harness store exposes it.
- A per-harness default may be configured, but an explicit per-message model always wins.

## Capability levels

Every harness is reported at one of three levels by `shadow scan`, `shadow doctor --all` and `shadow mission`:

| Level | Requirements | What it means |
|---|---|---|
| `full-control` | Wake path + new-session path + per-message model select (`model: cli`) with the harness CLI on PATH | Shadow can wake, start a brand-new session and choose the model/agent (OpenCode with `opencode` available) |
| `two-way-messaging` | Native MCP adapter, but at least one control is missing | Mail arrives and can be answered; the level line names what cannot be done (`wake`, `new session`, `model select`) |
| `instructions-only` | No native MCP surface (Aider, `manual` harnesses) | Shadow can install instructions only; live tools and missions are unavailable |

When the OpenCode CLI is absent the level drops to `two-way-messaging` and the report says `cannot wake, new session, model select`; messages fall back to the inbox and a mission fails before delivery with that reason. Capability is exposed on every `scanHarnesses`/`statusFor` result as `capabilityLevel` (`level`, `wake`, `new_session`, `model_select`, `missing`, `reason`), alongside the per-adapter `capabilities` (`model`/`agent`: `cli|config|session|none`).

Mission requirements:

- `shadow mission` always targets a **new** OpenCode session (`opencode run --model ... [--agent ...] <task>` with no `--session`), never an existing chat.
- The mission directory defaults to the caller's cwd/project, never the ShadowMeshBridge install folder; `--directory <project>` overrides it visibly. Mission receipts/show/watch/MCP include plain open instructions (app, folder name/path, exact chat title, how to find it in GUI History). `shadow mission open <id>` opens only the project folder for OpenCode (reports `opened_chat: false`) and prints the exact title to click; unsupported harnesses report `supported: false` with instructions.
- Model IDs are validated against the harness model list (`opencode models`) before any delivery; an invalid primary fails with exit code 1 and closest matches unless a valid `--fallback-model` is given.
- Fallback models switch only on validation rejection or wake failure, and the switch is an explicit `model-fallback` event in the mission log.
