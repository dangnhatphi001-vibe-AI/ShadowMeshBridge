// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Regression tests for the universal harness installer and capability declarations.
// Uses isolated fixture homes only; never touches the real home directory.
//   node tests/universaltest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ROOT, MCP_PATH, CLI_PATH, NODE, HARNESSES, byId, capabilitiesFor, harnessPaths, makeContext,
  displayPath, systemLauncherSpec, scanHarnesses, executeDoctorAll,
} from '../scripts/harnesses.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'scripts', 'shadow.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-universal-test-'));
const home = path.join(tmp, 'home');
const bin = path.join(tmp, 'bin');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(bin, { recursive: true });

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };
const f = (...p) => path.join(home, ...p);
const put = (p, data, mode) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n');
  if (mode) fs.chmodSync(p, mode);
};
const fakeBin = name => {
  if (process.platform === 'win32') put(path.join(bin, `${name}.cmd`), '@echo off\r\nexit /b 0\r\n');
  else put(path.join(bin, name), '#!/bin/sh\nexit 0\n', 0o755);
};
for (const name of ['claude', 'codex', 'opencode', 'cursor', 'code', 'copilot', 'windsurf', 'zed', 'kimi', 'auggie']) fakeBin(name);

const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  APPDATA: f('AppData', 'Roaming'),
  LOCALAPPDATA: f('AppData', 'Local'),
  XDG_CONFIG_HOME: f('.config'),
  XDG_DATA_HOME: f('.local', 'share'),
  XDG_STATE_HOME: f('.local', 'state'),
  XDG_CACHE_HOME: f('.cache'),
  PATH: bin,
  SHADOW_DATA_DIR: path.join(tmp, 'data'),
  // Keep a host-installed Antigravity binary out of detection: fixture homes only.
  SHADOW_AGY_EXE: path.join(tmp, 'no-such-antigravity-language-server'),
};
for (const k of ['SHADOW_SYSTEM_BIN', 'SHADOW_OPENCODE_EXE', 'SHADOW_OPENCODE_DB', 'SHADOW_OPENCODE_CONFIG_DIR',
  'SHADOW_OPENCODE_DATA_DIR', 'SHADOW_OPENCODE_STATE_DIR', 'SHADOW_OPENCODE_CACHE_DIR', 'OPENCODE_DB', 'OPENCODE_CONFIG_DIR',
  'SHADOW_CLAUDE_DIRS', 'SHADOW_CODEX_INDEX', 'SHADOW_AGY_DIR', 'SHADOW_CODEX_EXE']) delete env[k];

const fixtureCtx = makeContext({ platform: process.platform, env, home, node: NODE, mcp: MCP_PATH, cli: CLI_PATH });
const configPath = (id, c = fixtureCtx) => byId(id).configFiles(c)[0];
const vscodeMcp = configPath('vscode');
const zedSettings = configPath('zed');

const run = (args, extraEnv = {}) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...env, ...extraEnv }, encoding: 'utf8', cwd: tmp });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, stdout: r.stdout || '', stderr: r.stderr || '' };
};
const parseLoose = file => {
  const clean = fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(clean);
};
const strip = s => s.replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1');
const snapshot = dir => {
  const out = {};
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p);
      if (e.isSymbolicLink()) out[rel] = `link:${fs.readlinkSync(p)}`;
      else if (e.isDirectory()) { out[rel] = 'dir'; walk(p); }
      else if (e.isFile()) out[rel] = `file:${fs.readFileSync(p, 'utf8')}`;
    }
  };
  walk(dir);
  return out;
};
const sameSnapshot = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const listTmpFiles = dir => Object.keys(snapshot(dir)).filter(n => n.includes('.shadow-tmp-'));

// --------------------------------------------------------------------------- fixtures
// Tier 1
put(f('.claude.json'), { numStartups: 3, mcpServers: { other: { command: 'x' } } });
put(f('.claude', 'settings.json'), { theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo other' }] }] } });
put(f('.claude', 'skills', 'other.txt'), 'keep me\n');
put(f('.codex', 'config.toml'), 'model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "echo"\nargs = ["hi"]\n');
put(f('.codex', 'hooks.json'), { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] }] } });
put(f('.gemini', 'antigravity', 'annotations', 'x.pbtxt'), 'title: "Test chat"\n');
put(f('.gemini', 'config', 'config.json'), { userSettings: { a: 1 }, sidecars: { other: { enabled: true, projectId: 'p1', schemaVersion: 1 } } });
put(f('.gemini', 'config', 'mcp_config.json'), { mcpServers: { other: { command: 'x' } } });
put(f('.gemini', 'settings.json'), { theme: 'gemini-theme', mcpServers: { other: { command: 'x' } } });
put(f('.config', 'opencode', 'opencode.json'),
  '// keep opencode comment\n{\n  "theme": "x",\n  "mcp": {\n    // other server comment\n    "other": { "type": "local", "command": ["x"] },\n  },\n}\n');
put(f('.config', 'opencode', 'opencode.jsonc'), '// keep jsonc untouched\n{"theme":"other","mcp":{"servers":{"other2":{"type":"local","command":["z"]}}}}\n');
// Tier 2 real
put(f('.cursor', 'mcp.json'), '{\n  // cursor comment\n  "mcpServers": {\n    "other": { "command": "x", "args": [] }\n  }\n}\n');
put(vscodeMcp, { servers: { other: { type: 'stdio', command: 'x' } }, inputs: [] });
put(f('.copilot', 'mcp-config.json'), { mcpServers: { other: { type: 'local', command: 'x', args: [] } } });
put(f('.codeium', 'windsurf', 'mcp_config.json'), { mcpServers: { other: { command: 'x' } } });
put(zedSettings, { theme: 'zed-theme', context_servers: { other: { source: 'custom', command: { path: 'x' } } } });
put(f('.cline', 'cline_mcp_settings.json'), { mcpServers: { other: { command: 'x' } } });
put(f('.roo', 'mcp.json'), { mcpServers: { other: { command: 'x' } } });
put(f('.config', 'kilo', 'kilo.jsonc'), '{\n  // kilo comment\n  "$schema": "x",\n  "mcp": {\n    "other": { "type": "local", "command": ["x"] },\n  },\n}\n');
put(f('.qwen', 'settings.json'), { mcpServers: { other: { command: 'x' } } });
put(f('.config', 'crush', 'crush.json'), { mcp: { other: { type: 'stdio', command: 'x' } } });
put(f('.config', 'goose', 'config.yaml'), 'GOOSE_PROVIDER: openai\nextensions:\n  other:\n    type: stdio\n    cmd: x\n    enabled: true\n');
put(f('.kiro', 'settings', 'mcp.json'), { mcpServers: { other: { command: 'x' } } });
// Tier 2 manual: .kimi dir + PATH, Augment only on PATH, Tabnine only in VS Code extension storage.
put(f('.kimi', 'config.toml'), 'model = "kimi"\n');
put(f('.vscode', 'extensions', 'tabnine.tabnine-vscode-3.0.0', 'package.json'), '{"name":"tabnine"}\n');
// Tier 3
put(f('.aider.conf.yml'), 'model: gpt-5\n');

const original = {
  cursor: fs.readFileSync(f('.cursor', 'mcp.json'), 'utf8'),
  claude: fs.readFileSync(f('.claude.json'), 'utf8'),
  opencode: fs.readFileSync(f('.config', 'opencode', 'opencode.json'), 'utf8'),
  kilo: fs.readFileSync(f('.config', 'kilo', 'kilo.jsonc'), 'utf8'),
  goose: fs.readFileSync(f('.config', 'goose', 'config.yaml'), 'utf8'),
  codex: fs.readFileSync(f('.codex', 'config.toml'), 'utf8'),
  zed: fs.readFileSync(zedSettings, 'utf8'),
};

// --------------------------------------------------------------------------- capability declarations
const CAPS = new Set(['cli', 'config', 'session', 'none']);
check(HARNESSES.every(d => d.capabilities && CAPS.has(d.capabilities.model) && CAPS.has(d.capabilities.agent)),
  `every harness adapter declares model/agent capability (${HARNESSES.length} harnesses)`);
check(capabilitiesFor('opencode').model === 'cli' && capabilitiesFor('opencode').agent === 'cli',
  'OpenCode declares CLI model/agent selection');
check(capabilitiesFor('claude').model === 'session' && capabilitiesFor('claude').agent === 'session',
  'Claude Code declares session model/agent selection');
check(capabilitiesFor('cursor').model === 'session' && capabilitiesFor('cursor').agent === 'session',
  'Cursor declares session model/agent selection');
check(capabilitiesFor('aider').model === 'none' && capabilitiesFor('aider').agent === 'none',
  'Aider declares no model/agent selection');
check(capabilitiesFor('name').model === 'none' && capabilitiesFor('name').agent === 'none',
  'custom-name mailboxes declare no model/agent selection');
check(HARNESSES.filter(d => d.adapter === 'manual').every(d => d.capabilities.model && d.capabilities.agent),
  'manual harnesses still declare model/agent capabilities');
const realTier2 = ['cursor', 'vscode', 'copilot', 'windsurf', 'zed', 'cline', 'roo', 'kilo', 'gemini', 'qwen', 'crush', 'goose', 'kiro'];
check(realTier2.every(id => { const d = byId(id); return d && d.tier === 2 && d.adapter !== 'manual'; }),
  'all 13 documented Tier 2 harnesses have real adapters');
check(byId('kimi').adapter === 'manual' && byId('continue').adapter === 'manual' && byId('tabnine').adapter === 'manual',
  'undocumented vendor formats are reported manual (kimi, continue, tabnine)');

// --------------------------------------------------------------------------- cross-platform path fixtures
const linuxPaths = id => harnessPaths(id, { platform: 'linux', home: '/home/u', env: {}, node: '/n', mcp: '/m', cli: '/c' });
const darwinPaths = id => harnessPaths(id, { platform: 'darwin', home: '/Users/u', env: {}, node: '/n', mcp: '/m', cli: '/c' });
const winPaths = id => harnessPaths(id, { platform: 'win32', home: 'C:\\Users\\u', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, node: 'C:\\n', mcp: 'C:\\m', cli: 'C:\\c' });
check(linuxPaths('claude').configFiles[0] === '/home/u/.claude.json'
  && linuxPaths('cursor').configFiles[0] === '/home/u/.cursor/mcp.json'
  && linuxPaths('vscode').configFiles[0] === '/home/u/.config/Code/User/mcp.json'
  && linuxPaths('zed').configFiles[0] === '/home/u/.config/zed/settings.json'
  && linuxPaths('kilo').configFiles[0] === '/home/u/.config/kilo/kilo.jsonc'
  && linuxPaths('crush').configFiles[0] === '/home/u/.config/crush/crush.json'
  && linuxPaths('goose').configFiles[0] === '/home/u/.config/goose/config.yaml',
  'Linux fixture home resolves Tier 1/2 config paths');
const xdgLinux = harnessPaths('kilo', { platform: 'linux', home: '/home/u', env: { XDG_CONFIG_HOME: '/xdg' }, node: '/n', mcp: '/m', cli: '/c' });
check(xdgLinux.configFiles[0] === '/xdg/kilo/kilo.jsonc', 'Linux XDG_CONFIG_HOME overrides ~/.config');
check(darwinPaths('claude').configFiles[0] === '/Users/u/.claude.json'
  && darwinPaths('vscode').configFiles[0] === '/Users/u/Library/Application Support/Code/User/mcp.json'
  && darwinPaths('zed').configFiles[0] === '/Users/u/.config/zed/settings.json'
  && darwinPaths('cline').configFiles[0] === '/Users/u/.cline/cline_mcp_settings.json'
  && darwinPaths('copilot').configFiles[0] === '/Users/u/.copilot/mcp-config.json',
  'macOS fixture home resolves app-support and dotfile paths');
check(winPaths('claude').configFiles[0] === 'C:\\Users\\u\\.claude.json'
  && winPaths('cursor').configFiles[0] === 'C:\\Users\\u\\.cursor\\mcp.json'
  && winPaths('vscode').configFiles[0] === 'C:\\Users\\u\\AppData\\Roaming\\Code\\User\\mcp.json'
  && winPaths('cline').configFiles[0] === 'C:\\Users\\u\\.cline\\cline_mcp_settings.json'
  && winPaths('kilo').configFiles[0] === 'C:\\Users\\u\\.config\\kilo\\kilo.jsonc',
  'Windows fixture home resolves APPDATA and dotfile paths');
const winCtx = makeContext({ platform: 'win32', env: { USERPROFILE: 'C:\\Users\\u', APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, node: 'n', mcp: 'm', cli: 'c' });
check(winCtx.home === 'C:\\Users\\u'
  && displayPath('C:\\Users\\u\\.cursor\\mcp.json', winCtx) === '~/.cursor/mcp.json',
  'Windows context uses USERPROFILE and displays home-relative paths');
const macCtx = makeContext({ platform: 'darwin', env: {}, home: '/Users/u', node: 'n', mcp: 'm', cli: 'c' });
check(displayPath('/Users/u/Library/Application Support/Code/User/mcp.json', macCtx) === '~/Library/Application Support/Code/User/mcp.json',
  'macOS displayPath shortens the fixture home');

// --------------------------------------------------------------------------- scan + dry-run write nothing
const snap0 = snapshot(home);
const scan0 = run(['scan']);
check(scan0.status === 0, 'shadow scan exits 0');
check(['Claude Code', 'Codex', 'Antigravity', 'OpenCode', 'Cursor', 'VS Code + GitHub Copilot', 'GitHub Copilot CLI',
  'Windsurf / Devin Desktop', 'Zed', 'Cline', 'Roo Code', 'Kilo Code', 'Gemini CLI', 'Qwen Code', 'Crush', 'Goose', 'Kiro',
  'Aider', 'Kimi Code CLI', 'Augment / Auggie', 'Tabnine']
  .every(label => scan0.out.includes(label)), 'scan detects all fixture harnesses (Tier 1/2/3, PATH and extension storage)');
check(scan0.out.includes('Tabnine (tabnine)') && scan0.out.includes('VS Code extension storage'),
  'scan detects a harness from VS Code extension storage');
check(scan0.out.includes('Augment / Auggie (augment)') && scan0.out.includes('PATH auggie'),
  'scan detects a harness from PATH');
check(scan0.out.includes('OpenCode (opencode)') && scan0.out.includes('capabilities: model=cli agent=cli'),
  'scan reports OpenCode CLI capabilities');
check(scan0.out.includes('Aider (aider)') && scan0.out.includes('capabilities: model=none agent=none'),
  'scan reports Aider capabilities');
check(scan0.out.includes('Kimi Code CLI (kimi) — tier 2, adapter manual — manual')
  && /"args":\[".*shadow-mcp\.mjs"\],"env":\{"SHADOW_APP":"kimi"\}/.test(scan0.out),
  'scan reports manual harnesses with the exact stdio MCP command');
check(sameSnapshot(snap0, snapshot(home)), 'shadow scan modifies nothing');

const doc0run = run(['doctor', '--all']);
check(doc0run.status === 1 && doc0run.out.includes('✗ Cursor (cursor): not configured')
  && doc0run.out.includes('fix: run shadow install cursor')
  && doc0run.out.includes('fix: add this stdio MCP server to Kimi Code CLI by hand')
  && doc0run.out.includes('✗ Aider (aider)'),
  'doctor --all reports per-harness status and concrete fix lines before install');
check(sameSnapshot(snap0, snapshot(home)), 'doctor --all modifies nothing');

const dry = run(['install', '--dry-run']);
check(dry.status === 0 && dry.out.includes('Dry run: no files will be created or changed.')
  && dry.out.includes('write ~/.cursor/mcp.json (mcpServers.shadow)')
  && dry.out.includes('write ~/.config/kilo/kilo.jsonc (mcp.shadow)')
  && dry.out.includes('write ~/.config/goose/config.yaml (extensions.shadow)')
  && dry.out.includes('• Kimi Code CLI (kimi): manual')
  && dry.out.includes('link ~/.claude/skills/shadow')
  && dry.out.includes('backup ~/.cursor/mcp.json -> ~/.cursor/mcp.json.bak-shadow'),
  'install --dry-run lists exact files, keys, backups, links and manual commands');
check(sameSnapshot(snap0, snapshot(home)) && !fs.existsSync(f('.cursor', 'mcp.json.bak-shadow')),
  'install --dry-run writes no files, backups or links');

// --------------------------------------------------------------------------- explicit install + idempotency + backup
const instCursor = run(['install', 'cursor']);
check(instCursor.status === 0 && instCursor.out.includes('✓ Cursor (cursor): applying 1 change(s)'),
  'explicit shadow install cursor succeeds');
const cursorAfter1 = fs.readFileSync(f('.cursor', 'mcp.json'), 'utf8');
check(cursorAfter1.includes('// cursor comment') && parseLoose(f('.cursor', 'mcp.json')).mcpServers.shadow?.env?.SHADOW_APP === 'cursor'
  && parseLoose(f('.cursor', 'mcp.json')).mcpServers.other?.command === 'x',
  'Cursor config gained shadow and preserved comments/other servers');
check(fs.existsSync(f('.cursor', 'mcp.json.bak-shadow')) && fs.readFileSync(f('.cursor', 'mcp.json.bak-shadow'), 'utf8') === original.cursor,
  'changed file is backed up once as <file>.bak-shadow with original content');
check(fs.readFileSync(f('.claude.json'), 'utf8') === original.claude && !fs.existsSync(f('.claude', 'skills', 'shadow')),
  'explicit install cursor leaves other harnesses untouched');
const mtime1 = fs.statSync(f('.cursor', 'mcp.json')).mtimeMs;
const instCursor2 = run(['install', 'cursor']);
check(instCursor2.status === 0 && instCursor2.out.includes('already configured (no changes)')
  && fs.statSync(f('.cursor', 'mcp.json')).mtimeMs === mtime1 && fs.readFileSync(f('.cursor', 'mcp.json'), 'utf8') === cursorAfter1,
  'repeat install is idempotent (no rewrite, no mtime change)');
check(run(['install', 'no-such-harness']).status === 1 && /Unknown harness/.test(run(['install', 'no-such-harness']).out),
  'unknown harness name fails with a clear error');
check(run(['install', '--bogus']).status === 1 && /unknown option/.test(run(['install', '--bogus']).out),
  'unknown option fails with a clear error');

// --------------------------------------------------------------------------- install --all
const inst = run(['install', '--all']);
check(inst.status === 0, 'shadow install --all exits 0');
check(inst.out.includes('Cursor (cursor): already configured (no changes)')
  && inst.out.includes('• Kimi Code CLI (kimi): manual')
  && inst.out.includes('command: ' + NODE) && inst.out.includes(`args: ["${MCP_PATH}"]`)
  && inst.out.includes('env: {"SHADOW_APP":"kimi"}'),
  'install --all reports already-configured and manual instructions with exact stdio command');
check(!fs.existsSync(f('.kimi', 'mcp.json')) && !fs.existsSync(f('.augment')) && !fs.existsSync(f('.tabnine')),
  'manual harnesses have no config guessed/written');
check(listTmpFiles(home).length === 0, 'atomic writes leave no temporary files behind');

// Tier 1 real adapters
const claude = parseLoose(f('.claude.json'));
check(claude.mcpServers.shadow?.command === NODE && claude.mcpServers.shadow?.args?.[0] === MCP_PATH
  && claude.mcpServers.shadow?.env?.SHADOW_APP === 'claude'
  && claude.numStartups === 3 && claude.mcpServers.other?.command === 'x',
  'Claude Code MCP server installed preserving existing keys');
const claudeSettings = parseLoose(f('.claude', 'settings.json'));
check(claudeSettings.theme === 'dark'
  && ['SessionStart', 'Stop'].every(ev => claudeSettings.hooks?.[ev]?.some(g => g.hooks?.some(h => String(h.command).includes('shadow.mjs') && String(h.command).includes('claude-watch') && h.asyncRewake)))
  && claudeSettings.hooks?.Stop?.some(g => g.hooks?.some(h => h.command === 'echo other')),
  'Claude Code hooks installed preserving existing hooks and settings');
check(fs.existsSync(f('.claude', 'skills', 'shadow')) && fs.readFileSync(f('.claude', 'skills', 'other.txt'), 'utf8') === 'keep me\n',
  'Claude skill link installed and existing skill files preserved');
const codexToml = fs.readFileSync(f('.codex', 'config.toml'), 'utf8');
const codexHooks = parseLoose(f('.codex', 'hooks.json'));
check(codexToml.includes('model = "gpt-5"') && codexToml.includes('[mcp_servers.other]')
  && codexToml.includes('[mcp_servers.shadow]') && codexToml.includes(JSON.stringify(MCP_PATH))
  && codexToml.includes("SHADOW_APP = 'codex'") && codexHooks.hooks?.UserPromptSubmit?.length === 1
  && codexHooks.hooks?.PostToolUse?.some(g => g.hooks?.some(h => h.command === 'echo other')),
  'Codex MCP server and hooks installed preserving existing TOML/hooks');
check(fs.existsSync(f('.codex', 'skills', 'shadow')), 'Codex skill link installed');
const agyCfg = parseLoose(f('.gemini', 'config', 'config.json'));
const agyMcp = parseLoose(f('.gemini', 'config', 'mcp_config.json'));
const agySidecar = parseLoose(f('.gemini', 'config', 'sidecars', 'shadow', 'sidecar.json'));
const agyProject = path.join(f('.gemini', 'config', 'projects'), `${agyCfg.sidecars.shadow.projectId}.json`);
check(agyCfg.userSettings?.a === 1 && agyCfg.sidecars.other?.enabled === true && agyCfg.sidecars.shadow?.enabled === true
  && fs.existsSync(agyProject) && agySidecar.args?.[1] === 'agy-deliver'
  && agyMcp.mcpServers.shadow?.env?.SHADOW_APP === 'agy' && agyMcp.mcpServers.other?.command === 'x',
  'Antigravity MCP config, sidecar registration and project installed preserving existing entries');
check(fs.existsSync(f('.gemini', 'config', 'skills', 'shadow')), 'Antigravity skill link installed');
const ocRaw = fs.readFileSync(f('.config', 'opencode', 'opencode.json'), 'utf8');
const oc = parseLoose(f('.config', 'opencode', 'opencode.json'));
check(ocRaw.includes('// keep opencode comment') && ocRaw.includes('// other server comment')
  && oc.mcp.servers.shadow?.type === 'local' && oc.mcp.servers.shadow?.command?.[0] === NODE
  && oc.mcp.servers.shadow?.environment?.SHADOW_APP === 'opencode' && oc.mcp.other?.type === 'local',
  'OpenCode MCP server installed preserving JSONC comments and other servers');
check(fs.readFileSync(f('.config', 'opencode', 'opencode.jsonc'), 'utf8').includes('// keep jsonc untouched')
  && !fs.readFileSync(f('.config', 'opencode', 'opencode.jsonc'), 'utf8').includes('shadow'),
  'OpenCode opencode.jsonc untouched when opencode.json is active');
check(fs.existsSync(f('.config', 'opencode', 'skills', 'shadow')), 'OpenCode skill link installed');

// Tier 2 real adapters
check(parseLoose(f('.cursor', 'mcp.json')).mcpServers.shadow?.args?.[0] === MCP_PATH, 'Cursor MCP server present');
const vscode = parseLoose(vscodeMcp);
check(vscode.servers.shadow?.type === 'stdio' && vscode.servers.shadow?.command === NODE
  && vscode.servers.shadow?.args?.[0] === MCP_PATH && vscode.servers.shadow?.env?.SHADOW_APP === 'vscode'
  && vscode.servers.other?.command === 'x' && Array.isArray(vscode.inputs), 'VS Code + Copilot servers.mcp installed preserving others');
const copilot = parseLoose(f('.copilot', 'mcp-config.json'));
check(copilot.mcpServers.shadow?.type === 'local' && copilot.mcpServers.shadow?.env?.SHADOW_APP === 'copilot'
  && copilot.mcpServers.other?.command === 'x', 'GitHub Copilot CLI mcpServers.shadow installed preserving others');
const windsurf = parseLoose(f('.codeium', 'windsurf', 'mcp_config.json'));
check(windsurf.mcpServers.shadow?.env?.SHADOW_APP === 'windsurf' && windsurf.mcpServers.other?.command === 'x',
  'Windsurf mcpServers.shadow installed preserving others');
const zed = parseLoose(zedSettings);
check(zed.theme === 'zed-theme' && zed.context_servers.other?.source === 'custom'
  && zed.context_servers.shadow?.source === 'custom' && zed.context_servers.shadow?.command?.path === NODE
  && zed.context_servers.shadow?.command?.env?.SHADOW_APP === 'zed', 'Zed context_servers.shadow installed preserving others');
const cline = parseLoose(f('.cline', 'cline_mcp_settings.json'));
check(cline.mcpServers.shadow?.env?.SHADOW_APP === 'cline' && cline.mcpServers.other?.command === 'x',
  'Cline mcpServers.shadow installed preserving others');
const roo = parseLoose(f('.roo', 'mcp.json'));
check(roo.mcpServers.shadow?.env?.SHADOW_APP === 'roo' && roo.mcpServers.other?.command === 'x',
  'Roo Code mcpServers.shadow installed preserving others');
const kiloRaw = fs.readFileSync(f('.config', 'kilo', 'kilo.jsonc'), 'utf8');
const kilo = parseLoose(f('.config', 'kilo', 'kilo.jsonc'));
check(kiloRaw.includes('// kilo comment') && kilo.$schema === 'x' && kilo.mcp.shadow?.type === 'local'
  && kilo.mcp.shadow?.environment?.SHADOW_APP === 'kilo' && kilo.mcp.other?.command?.[0] === 'x',
  'Kilo Code kilo.jsonc installed preserving comments and other servers');
const gem = parseLoose(f('.gemini', 'settings.json'));
check(gem.theme === 'gemini-theme' && gem.mcpServers.shadow?.env?.SHADOW_APP === 'gemini' && gem.mcpServers.other?.command === 'x',
  'Gemini CLI mcpServers.shadow installed preserving others');
const qwen = parseLoose(f('.qwen', 'settings.json'));
check(qwen.mcpServers.shadow?.env?.SHADOW_APP === 'qwen' && qwen.mcpServers.other?.command === 'x',
  'Qwen Code mcpServers.shadow installed preserving others');
const crush = parseLoose(f('.config', 'crush', 'crush.json'));
check(crush.mcp.shadow?.type === 'stdio' && crush.mcp.shadow?.env?.SHADOW_APP === 'crush' && crush.mcp.other?.command === 'x',
  'Crush crush.json mcp.shadow installed preserving others');
const goose = fs.readFileSync(f('.config', 'goose', 'config.yaml'), 'utf8');
check(goose.includes('GOOSE_PROVIDER: openai') && goose.includes('other:') && goose.includes('shadow:')
  && goose.includes('SHADOW_APP: goose') && goose.includes('# BEGIN SHADOW') && goose.includes('# END SHADOW'),
  'Goose YAML extension block added preserving existing config');
const kiro = parseLoose(f('.kiro', 'settings', 'mcp.json'));
check(kiro.mcpServers.shadow?.env?.SHADOW_APP === 'kiro' && kiro.mcpServers.other?.command === 'x',
  'Kiro mcpServers.shadow installed preserving others');
// Tier 3
const aider = fs.readFileSync(f('.aider', 'SHADOW.md'), 'utf8');
check(aider.includes('<!-- BEGIN SHADOW -->') && aider.includes('Aider has no native MCP support') && aider.includes(CLI_PATH)
  && fs.readFileSync(f('.aider.conf.yml'), 'utf8') === 'model: gpt-5\n',
  'Aider instructions installed with explicit no-native-MCP note and config untouched');

// Backups created once for changed files only
check(fs.existsSync(f('.claude.json.bak-shadow')) && fs.readFileSync(f('.claude.json.bak-shadow'), 'utf8') === original.claude
  && fs.existsSync(f('.config', 'opencode', 'opencode.json.bak-shadow'))
  && fs.readFileSync(f('.config', 'opencode', 'opencode.json.bak-shadow'), 'utf8') === original.opencode
  && fs.existsSync(f('.config', 'kilo', 'kilo.jsonc.bak-shadow'))
  && fs.readFileSync(f('.config', 'kilo', 'kilo.jsonc.bak-shadow'), 'utf8') === original.kilo
  && fs.existsSync(f('.config', 'goose', 'config.yaml.bak-shadow'))
  && fs.readFileSync(f('.config', 'goose', 'config.yaml.bak-shadow'), 'utf8') === original.goose
  && fs.existsSync(f('.codex', 'config.toml.bak-shadow'))
  && fs.existsSync(zedSettings + '.bak-shadow')
  && fs.readFileSync(zedSettings + '.bak-shadow', 'utf8') === original.zed,
  'backups preserve pre-install content for rewritten JSON/JSONC/TOML/YAML files');
check(!fs.existsSync(f('.aider', 'SHADOW.md.bak-shadow')) && !fs.existsSync(agyProject + '.bak-shadow'),
  'installer-generated own files are not backed up');

// --------------------------------------------------------------------------- scan + doctor after install
const scan1 = run(['scan']);
check(scan1.status === 0 && scan1.out.includes('Cursor (cursor) — tier 2, adapter json — configured')
  && scan1.out.includes('OpenCode (opencode) — tier 1, adapter opencode — configured')
  && scan1.out.includes('Kimi Code CLI (kimi) — tier 2, adapter manual — manual')
  && scan1.out.includes('Aider (aider) — tier 3, adapter aider — configured'),
  'scan reports configured real adapters, manual harnesses and Aider');
const doc1 = run(['doctor', '--all']);
check(doc1.status === 0 && doc1.out.includes('All detected harnesses are configured.')
  && doc1.out.includes('fix: add this stdio MCP server to Kimi Code CLI by hand')
  && doc1.out.includes('vendor MCP config format is not documented precisely'),
  'doctor --all passes after install while keeping manual fix guidance');
const again = run(['install', '--all']);
check(again.status === 0 && !again.out.includes('applying') && again.out.includes('Nothing to change.')
  && again.out.includes('Kimi Code CLI (kimi): manual — vendor MCP config format is not documented precisely; nothing was written'),
  'second install --all is idempotent');

// --------------------------------------------------------------------------- uninstall
const snapBeforeUn1 = snapshot(home);
const unDry = run(['uninstall', '--dry-run', '--all']);
check(unDry.status === 0 && unDry.out.includes('Dry run') && unDry.out.includes('remove OpenCode MCP server')
  && unDry.out.includes('unlink ~/.claude/skills/shadow')
  && sameSnapshot(snapBeforeUn1, snapshot(home)), 'uninstall --dry-run reports removals and writes nothing');
const un = run(['uninstall', '--all']);
check(un.status === 0, 'shadow uninstall --all exits 0');
const cursor2 = fs.readFileSync(f('.cursor', 'mcp.json'), 'utf8');
check(cursor2.includes('// cursor comment') && !parseLoose(f('.cursor', 'mcp.json')).mcpServers.shadow
  && parseLoose(f('.cursor', 'mcp.json')).mcpServers.other?.command === 'x'
  && fs.existsSync(f('.cursor', 'mcp.json.bak-shadow'))
  && fs.readFileSync(f('.cursor', 'mcp.json.bak-shadow'), 'utf8') === original.cursor,
  'uninstall removes only Shadow entry from Cursor and keeps backup/comment/others');
const claude2 = parseLoose(f('.claude.json'));
const claudeSet2 = parseLoose(f('.claude', 'settings.json'));
check(!claude2.mcpServers.shadow && claude2.mcpServers.other && claude2.numStartups === 3
  && claudeSet2.theme === 'dark' && claudeSet2.hooks?.Stop?.some(g => g.hooks?.some(h => h.command === 'echo other'))
  && !claudeSet2.hooks?.Stop?.some(g => g.hooks?.some(h => String(h.command).includes('shadow.mjs')))
  && claudeSet2.hooks?.SessionStart === undefined,
  'uninstall removes Claude MCP server and hooks, keeping existing settings/hooks');
check(!fs.existsSync(f('.claude', 'skills', 'shadow')) && fs.readFileSync(f('.claude', 'skills', 'other.txt'), 'utf8') === 'keep me\n',
  'uninstall removes only Shadow skill link');
const codexToml2 = fs.readFileSync(f('.codex', 'config.toml'), 'utf8');
const codexHooks2 = parseLoose(f('.codex', 'hooks.json'));
check(codexToml2.includes('model = "gpt-5"') && codexToml2.includes('[mcp_servers.other]') && !codexToml2.includes('mcp_servers.shadow')
  && !codexHooks2.hooks?.UserPromptSubmit && codexHooks2.hooks?.PostToolUse?.some(g => g.hooks?.some(h => h.command === 'echo other'))
  && !fs.existsSync(f('.codex', 'skills', 'shadow')),
  'uninstall removes Codex MCP server, hooks and skill link, preserving existing config');
const agyCfg2 = parseLoose(f('.gemini', 'config', 'config.json'));
check(agyCfg2.userSettings?.a === 1 && agyCfg2.sidecars.other?.enabled === true && !agyCfg2.sidecars.shadow
  && !fs.existsSync(agyProject) && !fs.existsSync(f('.gemini', 'config', 'sidecars', 'shadow'))
  && !parseLoose(f('.gemini', 'config', 'mcp_config.json')).mcpServers.shadow
  && fs.existsSync(f('.gemini', 'antigravity', 'annotations', 'x.pbtxt'))
  && !fs.existsSync(f('.gemini', 'config', 'skills', 'shadow')),
  'uninstall removes Antigravity sidecar/MCP/skill entries and keeps its app data');
const oc2raw = fs.readFileSync(f('.config', 'opencode', 'opencode.json'), 'utf8');
const oc2 = parseLoose(f('.config', 'opencode', 'opencode.json'));
check(oc2raw.includes('// keep opencode comment') && oc2raw.includes('// other server comment')
  && !oc2.mcp.servers.shadow && oc2.mcp.other?.type === 'local' && oc2.theme === 'x'
  && !fs.existsSync(f('.config', 'opencode', 'skills', 'shadow')),
  'uninstall removes OpenCode entry/skill link preserving comments and others');
const vscode2 = parseLoose(vscodeMcp);
check(!vscode2.servers.shadow && vscode2.servers.other && Array.isArray(vscode2.inputs), 'VS Code shadow entry removed, others kept');
for (const id of ['copilot', 'windsurf', 'cline', 'roo', 'qwen', 'kiro']) {
  const p = parseLoose(configPath(id));
  const obj = id === 'windsurf' ? parseLoose(f('.codeium', 'windsurf', 'mcp_config.json')) : p;
  const container = id === 'qwen' || id === 'copilot' || id === 'windsurf' || id === 'cline' || id === 'roo' || id === 'kiro' ? obj.mcpServers : null;
  check(container && !container.shadow && container.other, `${id} shadow entry removed, others kept`);
}
const zed2 = parseLoose(zedSettings);
check(!zed2.context_servers.shadow && zed2.context_servers.other && zed2.theme === 'zed-theme', 'Zed shadow entry removed, others kept');
const kilo2raw = fs.readFileSync(f('.config', 'kilo', 'kilo.jsonc'), 'utf8');
const kilo2 = parseLoose(f('.config', 'kilo', 'kilo.jsonc'));
check(kilo2raw.includes('// kilo comment') && !kilo2.mcp.shadow && kilo2.mcp.other && kilo2.$schema === 'x',
  'uninstall removes Kilo entry preserving comments and others');
const gem2 = parseLoose(f('.gemini', 'settings.json'));
check(!gem2.mcpServers.shadow && gem2.mcpServers.other && gem2.theme === 'gemini-theme', 'Gemini shadow entry removed, others kept');
const crush2 = parseLoose(f('.config', 'crush', 'crush.json'));
check(!crush2.mcp.shadow && crush2.mcp.other, 'Crush shadow entry removed, others kept');
const goose2 = fs.readFileSync(f('.config', 'goose', 'config.yaml'), 'utf8');
check(goose2.includes('GOOSE_PROVIDER: openai') && goose2.includes('other:') && !goose2.includes('SHADOW') && !goose2.includes('shadow:'),
  'uninstall removes Goose Shadow block preserving existing config');
check(!fs.existsSync(f('.aider', 'SHADOW.md')) && fs.readFileSync(f('.aider.conf.yml'), 'utf8') === 'model: gpt-5\n',
  'uninstall removes generated Aider instructions and keeps its config');
check(!fs.existsSync(f('.kimi', 'mcp.json')) && !fs.existsSync(f('.augment')) && !fs.existsSync(f('.tabnine')),
  'uninstall leaves manual harnesses untouched');
check(run(['uninstall', '--all']).out.includes('Nothing to remove.') && run(['uninstall', 'cursor']).out.includes('nothing to remove'),
  'repeat uninstall / uninstall of clean harness is idempotent');

// Back up once: a later change must not overwrite the original .bak-shadow.
put(f('.cursor', 'mcp.json'), cursor2.replace('"mcpServers": {', '"mcpServers": {\n    "later": { "command": "y" },'));
const rein = run(['install', 'cursor']);
const cursor3 = parseLoose(f('.cursor', 'mcp.json'));
check(rein.status === 0 && cursor3.mcpServers.shadow && cursor3.mcpServers.later
  && fs.readFileSync(f('.cursor', 'mcp.json.bak-shadow'), 'utf8') === original.cursor,
  'later reinstall keeps the original single .bak-shadow backup');
check(run(['uninstall', 'cursor']).status === 0 && parseLoose(f('.cursor', 'mcp.json')).mcpServers.later
  && !parseLoose(f('.cursor', 'mcp.json')).mcpServers.shadow,
  'uninstall cursor removes only shadow and keeps later changes');

// --------------------------------------------------------------------------- system launcher + cross-platform spec
const sysDir = path.join(tmp, 'sysbin');
const sysEnv = { SHADOW_SYSTEM_BIN: sysDir };
const sysFile = path.join(sysDir, process.platform === 'win32' ? 'shadow.cmd' : 'shadow');
const oldLauncher = process.platform === 'win32' ? '@echo off\r\necho old launcher\r\n' : '#!/bin/sh\necho old launcher\n';
const snapBeforeSystem = snapshot(home);
const sysDry = run(['install', '--system', '--dry-run'], sysEnv);
check(sysDry.status === 0 && sysDry.out.includes('would install the shadow launcher')
  && !fs.existsSync(sysFile) && sameSnapshot(snapBeforeSystem, snapshot(home)),
  'install --system --dry-run writes nothing');
put(sysFile, oldLauncher, process.platform === 'win32' ? undefined : 0o755);
const sys = run(['install', '--system'], sysEnv);
const sysContent = fs.readFileSync(sysFile, 'utf8');
const expectedLauncher = systemLauncherSpec({ platform: process.platform, env: { SHADOW_SYSTEM_BIN: sysDir }, node: NODE, cli: CLI_PATH });
check(sys.status === 0 && sys.out.includes('installed shadow launcher')
  && sysContent === expectedLauncher.content
  && (process.platform === 'win32'
    ? sysContent.startsWith('@echo off\r\n') && sysContent.includes(`"${NODE}"`) && sysContent.includes(`"${CLI_PATH}"`)
    : sysContent.startsWith('#!/bin/sh') && (fs.statSync(sysFile).mode & 0o111))
  && fs.existsSync(`${sysFile}.bak-shadow`)
  && fs.readFileSync(`${sysFile}.bak-shadow`, 'utf8') === oldLauncher,
  'install --system installs only the launcher, backs up an existing one and makes it executable');
check(sameSnapshot(snapBeforeSystem, snapshot(home)), 'install --system never rewrites harness configs in the home directory');
const sys2 = run(['install', '--system'], sysEnv);
check(sys2.status === 0 && sys2.out.includes('already installed')
  && fs.readFileSync(`${sysFile}.bak-shadow`, 'utf8') === oldLauncher,
  'install --system is idempotent and keeps its backup once');
check(run(['install', '--system', '--all']).status === 1 && /cannot be combined/.test(run(['install', '--system', '--all']).out),
  'install --system rejects --all');
if (process.platform !== 'win32') {
  const badSys = run(['install', '--system'], { SHADOW_SYSTEM_BIN: '/dev/null/not-a-dir' });
  check(badSys.status === 1 && /fix:/.test(badSys.out), 'install --system fails clearly with a fix line when the bin dir is unwritable');
}
const winSpec = systemLauncherSpec({ platform: 'win32', env: { ProgramData: 'C:\\ProgramData' }, node: 'C:\\Program Files\\nodejs\\node.exe', cli: 'C:\\repo\\scripts\\shadow.mjs' });
check(winSpec.file === 'C:\\ProgramData\\ShadowMeshBridge\\bin\\shadow.cmd'
  && winSpec.content.includes('"C:\\Program Files\\nodejs\\node.exe" "C:\\repo\\scripts\\shadow.mjs" %*'),
  'Windows system launcher uses ProgramData and a .cmd wrapper');
const linSpec = systemLauncherSpec({ platform: 'linux', env: {}, node: '/usr/bin/node', cli: '/opt/ShadowMeshBridge/scripts/shadow.mjs' });
check(linSpec.file === '/usr/local/bin/shadow' && linSpec.content.startsWith('#!/bin/sh')
  && linSpec.content.includes("exec '/usr/bin/node' '/opt/ShadowMeshBridge/scripts/shadow.mjs' \"$@\""),
  'POSIX system launcher defaults to /usr/local/bin/shadow');

// --------------------------------------------------------------------------- corrupt-config handling
const badHome = path.join(tmp, 'bad-home');
const badEnv = {
  ...env, HOME: badHome, USERPROFILE: badHome, APPDATA: path.join(badHome, 'AppData', 'Roaming'),
  LOCALAPPDATA: path.join(badHome, 'AppData', 'Local'), XDG_CONFIG_HOME: path.join(badHome, '.config'),
  XDG_DATA_HOME: path.join(badHome, '.local', 'share'), XDG_STATE_HOME: path.join(badHome, '.local', 'state'),
  XDG_CACHE_HOME: path.join(badHome, '.cache'), PATH: path.join(badHome, 'bin'), SHADOW_DATA_DIR: path.join(tmp, 'bad-data'),
  SHADOW_AGY_EXE: path.join(tmp, 'no-such-antigravity-language-server'),
};
fs.mkdirSync(path.join(badHome, 'bin'), { recursive: true });
const badCtx = makeContext({ platform: process.platform, env: badEnv, home: badHome, node: NODE, mcp: MCP_PATH, cli: CLI_PATH });
const badZed = configPath('zed', badCtx);
const bput = (rel, data) => { const p = path.join(badHome, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p; };
const badCursor = bput('.cursor/mcp.json', '{broken');
const badKilo = bput('.config/kilo/kilo.jsonc', '{\n  // comment\n  "mcp": { broken\n');
const badClaude = bput('.claude.json', JSON.stringify([1, 2]));
fs.mkdirSync(path.dirname(badZed), { recursive: true });
fs.writeFileSync(badZed, '{\n  "theme": "ok"\n}\n');
const badRun = args => { const r = spawnSync(process.execPath, [CLI, ...args], { env: badEnv, encoding: 'utf8', cwd: tmp }); return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` }; };
const badScan = badRun(['scan']);
check(badScan.status === 0 && badScan.out.includes('Cursor (cursor)') && badScan.out.includes('config error')
  && badScan.out.includes('Kilo Code (kilo)') && badScan.out.includes('repair invalid JSON')
  && badScan.out.includes('Zed (zed)') && badScan.out.includes('not configured'),
  'scan reports corrupt config files without crashing');
const badInst = badRun(['install', '--all']);
check(badInst.status === 1 && /fix: repair or restore/.test(badInst.out)
  && fs.readFileSync(badCursor, 'utf8') === '{broken' && fs.readFileSync(badKilo, 'utf8').includes('// comment')
  && fs.existsSync(badCursor + '.bak-shadow') === false && fs.existsSync(badKilo + '.bak-shadow') === false,
  'install refuses to overwrite corrupt configs and writes no backups for them');
check(parseLoose(badZed).context_servers?.shadow?.command?.env?.SHADOW_APP === 'zed',
  'install --all still applies to healthy harnesses when another config is corrupt');
const badDoc = badRun(['doctor', '--all']);
check(badDoc.status === 1 && badDoc.out.includes('✗ Cursor (cursor): config error')
  && badDoc.out.includes('fix: repair invalid JSON in ~/.cursor/mcp.json')
  && badDoc.out.includes('✗ Kilo Code (kilo): config error')
  && badDoc.out.includes('fix: repair invalid JSON in ~/.config/kilo/kilo.jsonc')
  && badDoc.out.includes('✓ Zed (zed): configured'),
  'doctor --all fails on corrupt config with concrete fix lines');
const badUn = badRun(['uninstall', '--all']);
check(badUn.status === 1 && /repair or restore/.test(badUn.out)
  && fs.readFileSync(badCursor, 'utf8') === '{broken',
  'uninstall refuses to touch corrupt config and prints a fix line');

// --------------------------------------------------------------------------- direct API smoke
const ctx = makeContext({ platform: process.platform, env, home, node: NODE, mcp: MCP_PATH, cli: CLI });
const scanResults = scanHarnesses({ c: ctx });
check(scanResults.every(r => r.capabilities && CAPS.has(r.capabilities.model) && CAPS.has(r.capabilities.agent)),
  'scanHarnesses returns capability metadata for every harness');
const buf = { out: '', write(s) { this.out += s; } };
const docApi = executeDoctorAll({ c: ctx, out: buf });
check(typeof docApi.exitCode === 'number' && docApi.results.length > 0, 'executeDoctorAll returns structured results');

// --------------------------------------------------------------------------- cleanup
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
