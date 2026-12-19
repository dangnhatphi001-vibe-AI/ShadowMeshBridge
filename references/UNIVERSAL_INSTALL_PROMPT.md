# Prompt: universal harness installer for ShadowMeshBridge

You are working in the ShadowMeshBridge repository. Read `references/HARNESSES.md`, `README.md`, `AGENTS.md`, `scripts/install.mjs`, `scripts/platform.mjs`, `scripts/shadow.mjs` and the tests first.

Implement a fast terminal installer that applies ShadowMeshBridge to every detected AI coding harness on the machine.

Required commands:

```bash
shadow scan
shadow install --all
shadow install <harness...>
shadow install --dry-run
shadow uninstall --all
shadow doctor --all
shadow install --system
```

Requirements:

1. Scan the current user's home directory, app-data locations, editor extension storage and PATH for the harnesses listed in `references/HARNESSES.md`.
2. Implement real config adapters for every Tier 2 harness whose config format is documented in the registry. For vendor formats not documented precisely, detect and report `manual` with the exact stdio MCP command; never guess-write a config.
3. Preserve all existing config keys and other MCP servers. Back up each changed file once as `<file>.bak-shadow`. Writes must be atomic and idempotent.
4. Normal install must not require root/admin. `--system` may install only the `shadow` launcher into a system bin directory; it must not rewrite other users' harness configs.
5. `scan` and `--dry-run` must not modify anything.
6. `uninstall --all` removes only ShadowMeshBridge entries and skill links created by this installer.
7. `doctor --all` reports per-harness status and a concrete fix line.
8. Keep zero runtime dependencies and Node 24 compatibility. Windows, Linux and macOS path handling must be tested with fixture homes.
9. Add regression tests for detection, dry-run, install, idempotency, backup preservation, uninstall and corrupt-config handling. Existing tests must keep passing.
10. Update README and references/INSTALL.md with the new commands and supported harness table.
11. Do not publish, push, or install into the real home directory. Work only in the repository and test fixtures.
12. When done, report: files changed, harnesses with real adapters, harnesses reported manual, test count and exact commands run.

13. Add model/agent selection to message routing: `shadow_send` and CLI accept optional `model` and `agent`. For OpenCode, pass `--model provider/model#variant` and `--agent <name>` to the wake command. For every harness adapter declare whether model/agent selection is supported via CLI, config, session, or not at all. If a requested model/agent cannot be honored, report `model_applied: false` with a reason instead of silently using the session default. Add tests for pass-through and unsupported-model reporting.
