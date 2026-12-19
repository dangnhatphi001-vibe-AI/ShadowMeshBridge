#!/usr/bin/env node
// Shadow installer. Copyright (c) 2026 vuKhang (khangvicky). MIT License.
//   node scripts/install.mjs              install for every app found (Claude Code, Codex, Antigravity, OpenCode)
//   node scripts/install.mjs --check      verify the install, app by app
//   node scripts/install.mjs --doctor     full health check (stores, MCP, locks, presence, logs)
//   node scripts/install.mjs --uninstall  remove everything this installer added
// Every config file is backed up once (<file>.bak-shadow) before its first change.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_PLATFORMS, findOnPath, isWindows, opencodePaths, samePath, shellQuote, symlinkType } from './platform.mjs';
import { mcpHandshake } from './doctor.mjs';

const slashes = p => (isWindows() ? p.replace(/\\/g, '/') : p);
const ROOT = slashes(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const DATA = process.env.SHADOW_DATA_DIR || path.join(ROOT, 'data');
const HOME = os.homedir();
const NODE = slashes(process.execPath);
const MCP = `${ROOT}/scripts/shadow-mcp.mjs`, CLI = `${ROOT}/scripts/shadow.mjs`;
const NAME = 'shadow', SKILL = 'shadow', SIDECAR = 'shadow';
const LEGACY_NAME = 'ui_nexus_agent', LEGACY_SKILL = 'ui-nexus-agent';
const OC = opencodePaths({ env: process.env, home: HOME });
const P = {
  claudeDir: path.join(HOME, '.claude'), claudeJson: path.join(HOME, '.claude.json'),
  claudeSettings: path.join(HOME, '.claude', 'settings.json'), claudeSkills: path.join(HOME, '.claude', 'skills'),
  codexDir: path.join(HOME, '.codex'), codexToml: path.join(HOME, '.codex', 'config.toml'),
  codexHooks: path.join(HOME, '.codex', 'hooks.json'), codexSkills: path.join(HOME, '.codex', 'skills'),
  agyDir: path.join(HOME, '.gemini', 'antigravity'), agyMcp: path.join(HOME, '.gemini', 'config', 'mcp_config.json'),
  agyConfig: path.join(HOME, '.gemini', 'config', 'config.json'), agyProjects: path.join(HOME, '.gemini', 'config', 'projects'),
  agySidecar: path.join(HOME, '.gemini', 'config', 'sidecars', SIDECAR), agySkills: path.join(HOME, '.gemini', 'config', 'skills'),
  opencodeDir: OC.config, opencodeJson: path.join(OC.config, 'opencode.json'), opencodeSkills: OC.skills,
};
const CODEX_EVENTS = [['UserPromptSubmit', 'user_prompt_submit'], ['PostToolUse', 'post_tool_use'], ['Stop', 'stop'], ['Interrupt', 'interrupt']];
const BEGIN = '# BEGIN SHADOW', END = '# END SHADOW';
const LEGACY_BEGIN = '# BEGIN UI_NEXUS_AGENT', LEGACY_END = '# END UI_NEXUS_AGENT';

// Hooks run through a shell, so they use `node` from PATH when it is this same Node (no quoting issues).
// PATH is searched directly (where/which equivalent) without invoking a shell.
const onPath = findOnPath(isWindows() ? 'node.exe' : 'node');
const HOOK_NODE = onPath && samePath(slashes(onPath), NODE) ? 'node' : shellQuote(NODE);
const claudeCmd = `${HOOK_NODE} ${shellQuote(CLI)} claude-watch`, codexCmd = `${HOOK_NODE} ${shellQuote(CLI)} codex-hook`;
const RUN = 'run node scripts/install.mjs, then restart the app';
const ours = cmd => {
  if (typeof cmd !== 'string') return false;
  const norm = s => { const v = s.replace(/\\/g, '/'); return isWindows() ? v.toLowerCase() : v; };
  return norm(cmd).includes(norm(CLI)) || norm(cmd).includes(norm(`${ROOT}/scripts/nexus.mjs`));
};

const exists = p => fs.existsSync(p);
const readJson = (f, fb = {}) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (exists(f)) throw new Error(`${f} is not valid JSON: ${e.message}`); return fb; } };
function backup(f) { if (exists(f) && !exists(`${f}.bak-shadow`)) fs.copyFileSync(f, `${f}.bak-shadow`); }
function writeFile(f, text, own = false) { // own: a file only this installer writes, no backup
  if (!own) backup(f);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.shadow-tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, f);
}
const writeJson = (f, o, own) => writeFile(f, JSON.stringify(o, null, 2) + '\n', own);
function editJson(f, fn) { const o = readJson(f); fn(o); writeJson(f, o); }

// Skill folders are links to this repo (junction on Windows, symlink elsewhere),
// so every app reads the same SKILL.md.
function link(dir) {
  const at = path.join(dir, SKILL);
  let st = null; try { st = fs.lstatSync(at); } catch { /* none */ }
  if (st && !st.isSymbolicLink()) throw new Error(`${at} exists and is not a link; move it away first.`);
  if (st) fs.unlinkSync(at); // removes the link only, never its target
  fs.mkdirSync(dir, { recursive: true });
  unlinkLegacy(dir);
  fs.symlinkSync(ROOT, at, symlinkType());
}
function unlink(dir, name = SKILL) {
  if (name === SKILL) unlinkLegacy(dir);
  const at = path.join(dir, name);
  try { if (fs.lstatSync(at).isSymbolicLink()) fs.unlinkSync(at); } catch { /* none */ }
}
function unlinkLegacy(dir) { unlink(dir, LEGACY_SKILL); }
const linkTarget = dir => { try { return slashes(fs.realpathSync(path.join(dir, SKILL))); } catch { return null; } };

const mcpEntry = app => ({ type: 'stdio', command: NODE, args: [MCP], env: { SHADOW_APP: app } });
function hookList(list = [], cmd, extra, add) { // drop our old entries, optionally add the current one
  const kept = list.map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !ours(h.command)) })).filter(g => g.hooks.length);
  if (add) kept.push({ ...extra.group, hooks: [{ type: 'command', command: cmd, ...extra.hook }] });
  return kept;
}

function removeLegacyAgySidecar() {
  if (exists(P.agyConfig)) editJson(P.agyConfig, o => {
    const id = o.sidecars?.[LEGACY_SKILL]?.projectId;
    if (id) fs.rmSync(path.join(P.agyProjects, `${id}.json`), { force: true });
    if (o.sidecars) delete o.sidecars[LEGACY_SKILL];
  });
  const legacySidecar = path.join(HOME, '.gemini', 'config', 'sidecars', LEGACY_SKILL);
  fs.rmSync(path.join(legacySidecar, 'sidecar.json'), { force: true });
  try { fs.rmdirSync(legacySidecar); } catch { /* not empty or absent */ }
}

// ------------------------------------------------------------------- apps
const apps = {
  claude: {
    label: 'Claude Code', present: () => exists(P.claudeDir) || exists(P.claudeJson),
    install() {
      editJson(P.claudeJson, o => { o.mcpServers = { ...o.mcpServers, [NAME]: mcpEntry('claude') }; delete o.mcpServers[LEGACY_NAME]; });
      editJson(P.claudeSettings, o => {
        o.hooks ||= {};
        const hook = { asyncRewake: true, timeout: 86400, rewakeMessage: '[Shadow]', rewakeSummary: 'Shadow: new message' };
        for (const ev of ['SessionStart', 'Stop']) o.hooks[ev] = hookList(o.hooks[ev], claudeCmd, { group: {}, hook }, true);
      });
      link(P.claudeSkills);
    },
    uninstall() {
      if (exists(P.claudeJson)) editJson(P.claudeJson, o => { if (o.mcpServers) { delete o.mcpServers[NAME]; delete o.mcpServers[LEGACY_NAME]; } });
      if (exists(P.claudeSettings)) editJson(P.claudeSettings, o => {
        for (const ev of ['SessionStart', 'Stop']) if (o.hooks?.[ev]) { o.hooks[ev] = hookList(o.hooks[ev]); if (!o.hooks[ev].length) delete o.hooks[ev]; }
      });
      unlink(P.claudeSkills);
    },
    check() {
      const s = readJson(P.claudeSettings), m = readJson(P.claudeJson).mcpServers?.[NAME];
      return [
        ['MCP server in ~/.claude.json', m?.args?.[0] === MCP, RUN],
        ['SessionStart + Stop hooks (wake idle chats)', ['SessionStart', 'Stop'].every(ev => (s.hooks?.[ev] || []).some(g => g.hooks?.some(h => ours(h.command) && h.asyncRewake))), RUN],
        ['skill link', samePath(linkTarget(P.claudeSkills), ROOT), RUN],
      ];
    },
  },
  codex: {
    label: 'Codex', present: () => exists(P.codexDir),
    install() {
      const block = [BEGIN, `[mcp_servers.${NAME}]`, `command = ${JSON.stringify(NODE)}`, `args = [${JSON.stringify(MCP)}]`,
        'startup_timeout_sec = 10', 'tool_timeout_sec = 3700', '', `[mcp_servers.${NAME}.env]`, "SHADOW_APP = 'codex'", END].join('\n');
      const before = hookDefs(readJson(P.codexHooks).hooks);
      editJson(P.codexHooks, o => {
        o.hooks ||= {};
        for (const [ev] of CODEX_EVENTS) {
          const hook = { timeout: ev === 'Interrupt' ? 3 : 15, ...(ev === 'UserPromptSubmit' || ev === 'PostToolUse' ? { additionalContextLimit: 20000 } : {}) };
          o.hooks[ev] = hookList(o.hooks[ev], codexCmd, { group: ev === 'PostToolUse' ? { matcher: '.*' } : {}, hook }, true);
        }
      });
      // Codex keeps a trust record per hook position. Where our hook now differs from what was there,
      // drop that record, so Codex asks the user to trust it again and --check does not report stale trust.
      const after = hookDefs(readJson(P.codexHooks).hooks);
      const changed = [...after].filter(([k, def]) => before.get(k) !== def).map(([k]) => k);
      const toml = exists(P.codexToml) ? fs.readFileSync(P.codexToml, 'utf8') : '';
      writeFile(P.codexToml, stripTrust(stripBlock(stripBlock(toml, LEGACY_BEGIN, LEGACY_END)), changed).replace(/\s*$/, '\n\n') + block + '\n');
      link(P.codexSkills);
    },
    uninstall() {
      if (exists(P.codexToml)) writeFile(P.codexToml, stripBlock(stripBlock(fs.readFileSync(P.codexToml, 'utf8'), LEGACY_BEGIN, LEGACY_END)));
      if (exists(P.codexHooks)) editJson(P.codexHooks, o => {
        for (const [ev] of CODEX_EVENTS) if (o.hooks?.[ev]) { o.hooks[ev] = hookList(o.hooks[ev]); if (!o.hooks[ev].length) delete o.hooks[ev]; }
      });
      unlink(P.codexSkills);
    },
    check() {
      const toml = exists(P.codexToml) ? fs.readFileSync(P.codexToml, 'utf8') : '';
      const hooks = readJson(P.codexHooks).hooks || {};
      const where = ev => (hooks[ev] || []).findIndex(g => g.hooks?.some(h => ours(h.command)));
      // Codex records a hook the user trusted as [hooks.state.'<hooks.json>:<event>:<group>:<hook>'] with a trusted_hash.
      const trusted = CODEX_EVENTS.every(([ev, snake]) => {
        const g = where(ev);
        if (g < 0) return false;
        const h = hooks[ev][g].hooks.findIndex(x => ours(x.command));
        return toml.includes(`${P.codexHooks}:${snake}:${g}:${h}']\ntrusted_hash`) || toml.includes(`${P.codexHooks}:${snake}:${g}:${h}']\r\ntrusted_hash`);
      });
      return [
        ['MCP server in ~/.codex/config.toml', toml.includes(BEGIN) && toml.includes(JSON.stringify(MCP)), RUN],
        ['4 hooks in ~/.codex/hooks.json (mail reaches a busy chat)', CODEX_EVENTS.every(([ev]) => where(ev) >= 0), RUN],
        ['hooks trusted in Codex', trusted, 'the user opens Codex > Settings > Hooks and clicks "Trust all" (an agent cannot do this); until then mail to a busy Codex chat waits for the turn to end'],
        ['skill link', samePath(linkTarget(P.codexSkills), ROOT), RUN],
      ];
    },
  },
  agy: {
    label: 'Antigravity', present: () => exists(P.agyDir),
    install() {
      editJson(P.agyMcp, o => { o.mcpServers = { ...o.mcpServers, [NAME]: { command: NODE, args: [MCP], env: { SHADOW_APP: 'agy' } } }; delete o.mcpServers[LEGACY_NAME]; });
      removeLegacyAgySidecar();
      // Antigravity lets only its own children call agentapi, so delivery runs as a registered sidecar with its own project.
      const cfg = readJson(P.agyConfig);
      const projectId = cfg.sidecars?.[SIDECAR]?.projectId || crypto.randomUUID();
      writeJson(path.join(P.agyProjects, `${projectId}.json`), {
        id: projectId, name: SIDECAR, projectResources: {}, permissionGrants: { permissionGrants: {}, v2Migrated: true }, settings: {}, sidecar: { sidecarId: SIDECAR },
      }, true);
      writeJson(path.join(P.agySidecar, 'sidecar.json'), {
        command: NODE, args: [CLI, 'agy-deliver'], restart_policy: 'on-failure',
        display_name: 'Shadow delivery', description: 'Delivers Shadow messages into Antigravity chats.',
      }, true);
      editJson(P.agyConfig, o => { o.sidecars = { ...o.sidecars, [SIDECAR]: { enabled: true, projectId, schemaVersion: 1 } }; });
      link(P.agySkills);
    },
    uninstall() {
      if (exists(P.agyMcp)) editJson(P.agyMcp, o => { if (o.mcpServers) { delete o.mcpServers[NAME]; delete o.mcpServers[LEGACY_NAME]; } });
      removeLegacyAgySidecar();
      if (exists(P.agyConfig)) editJson(P.agyConfig, o => {
        const id = o.sidecars?.[SIDECAR]?.projectId;
        if (id) fs.rmSync(path.join(P.agyProjects, `${id}.json`), { force: true });
        if (o.sidecars) delete o.sidecars[SIDECAR];
      });
      fs.rmSync(path.join(P.agySidecar, 'sidecar.json'), { force: true });
      try { fs.rmdirSync(P.agySidecar); } catch { /* not empty or absent */ }
      unlink(P.agySkills);
    },
    check() {
      const cfg = readJson(P.agyConfig).sidecars?.[SIDECAR];
      const sc = readJson(path.join(P.agySidecar, 'sidecar.json'));
      const log = path.join(DATA, 'agy-deliver.log');
      // Only a start logged after the sidecar was (re)registered counts, not one from an older setup.
      const since = (() => { try { return fs.statSync(path.join(P.agySidecar, 'sidecar.json')).mtimeMs; } catch { return Infinity; } })();
      const started = exists(log) && fs.readFileSync(log, 'utf8').split('\n').slice(-200).some(l => {
        try { const e = JSON.parse(l); return e.event === 'start' && e.env_ok && Date.parse(e.at) > since; } catch { return false; }
      });
      return [
        ['MCP server in ~/.gemini/config/mcp_config.json', readJson(P.agyMcp).mcpServers?.[NAME]?.args?.[0] === MCP, RUN],
        ['delivery sidecar registered', Boolean(cfg?.enabled && exists(path.join(P.agyProjects, `${cfg.projectId}.json`)) && sc.args?.[0] === CLI), RUN],
        ['sidecar has started inside Antigravity', started, 'restart Antigravity and wait 30 s; if it stays ✗, read data/agy-deliver.log'],
        ['skill link', samePath(linkTarget(P.agySkills), ROOT), RUN],
      ];
    },
  },
  opencode: {
    label: 'OpenCode', present: () => exists(P.opencodeDir) || exists(OC.db) || exists(path.join(HOME, '.opencode')),
    install() {
      // OpenCode v2 config nests server entries under mcp.servers.<name>; the old flat
      // mcp.<name> shape is deprecated. Remove our old flat entry, keep everyone else's.
      editJson(P.opencodeJson, o => {
        if (!o.mcp || typeof o.mcp !== 'object' || Array.isArray(o.mcp)) o.mcp = {};
        if (!o.mcp.servers || typeof o.mcp.servers !== 'object' || Array.isArray(o.mcp.servers)) o.mcp.servers = {};
        o.mcp.servers[NAME] = { type: 'local', command: [NODE, MCP], environment: { SHADOW_APP: 'opencode' } };
        delete o.mcp[NAME];
        delete o.mcp.servers[LEGACY_NAME];
        delete o.mcp[LEGACY_NAME];
      });
      link(P.opencodeSkills);
    },
    uninstall() {
      if (exists(P.opencodeJson)) editJson(P.opencodeJson, o => {
        if (!o.mcp || typeof o.mcp !== 'object') return;
        if (o.mcp.servers && typeof o.mcp.servers === 'object') { delete o.mcp.servers[NAME]; delete o.mcp.servers[LEGACY_NAME]; }
        delete o.mcp[NAME]; // legacy flat entry from an older install
        delete o.mcp[LEGACY_NAME];
      });
      unlink(P.opencodeSkills);
    },
    check() {
      const mcp = readJson(P.opencodeJson).mcp || {};
      const e = mcp.servers?.[NAME];
      const good = e?.type === 'local' && Array.isArray(e.command) && e.command[0] === NODE && e.command[1] === MCP
        && e.environment?.SHADOW_APP === 'opencode' && !mcp[NAME] && !mcp[LEGACY_NAME] && !mcp.servers?.[LEGACY_NAME];
      return [
        ['MCP server in opencode.json (mcp.servers.shadow)', good, RUN],
        ['skill link', samePath(linkTarget(P.opencodeSkills), ROOT), RUN],
      ];
    },
  },
};
// Codex trust keys look like `<hooks.json path>:<event_snake>:<group>:<hook>`; map each to its hook definition.
function hookDefs(hooks = {}) {
  const out = new Map();
  for (const [ev, snake] of CODEX_EVENTS) (hooks[ev] || []).forEach((g, gi) => (g.hooks || []).forEach((h, hi) =>
    out.set(`${P.codexHooks}:${snake}:${gi}:${hi}`, JSON.stringify({ matcher: g.matcher, ...h }))));
  return out;
}
function stripTrust(toml, keys) {
  if (!keys.length) return toml;
  const lines = toml.split(/\r?\n/), out = [];
  for (let i = 0; i < lines.length; i++) {
    if (keys.some(k => lines[i].trim() === `[hooks.state.'${k}']`)) {
      while (i + 1 < lines.length && lines[i + 1].trim() && !lines[i + 1].trim().startsWith('[')) i++;
      continue;
    }
    out.push(lines[i]);
  }
  return out.join('\n');
}
function stripBlock(toml, begin = BEGIN, end = END) {
  const a = toml.indexOf(begin), b = toml.indexOf(end);
  return a < 0 || b < a ? toml : (toml.slice(0, a).replace(/\s*$/, '\n') + toml.slice(b + end.length).replace(/^\s*/, '')).replace(/^\n+$/, '');
}

// --------------------------------------------------------------------- main
const mode = process.argv.includes('--uninstall') ? 'uninstall' : process.argv.includes('--check') ? 'check'
  : process.argv.includes('--doctor') ? 'doctor' : 'install';
const major = Number(process.versions.node.split('.')[0]);
if (!SUPPORTED_PLATFORMS.includes(process.platform)) console.log(`! Shadow is tested on Windows, Linux and macOS; ${process.platform} is untested.`);
if (major < 24) { console.log(`✗ Node ${process.versions.node}: Shadow needs Node 24 or newer.`); process.exit(1); }
const found = Object.entries(apps).filter(([, a]) => a.present());
if (!found.length && mode !== 'uninstall' && mode !== 'doctor') { console.log('No Claude Code, Codex, Antigravity or OpenCode data found in your home folder. Open one of the apps once, then run again.'); process.exit(1); }

let bad = 0;
if (mode === 'doctor') {
  const { doctor } = await import('./doctor.mjs');
  process.exitCode = await doctor();
} else if (mode === 'check') {
  const ok = await mcpHandshake();
  console.log(`${ok ? '✓' : '✗'} Node ${process.versions.node}, MCP server starts and lists its tools`);
  if (!ok) { bad++; console.log('    fix: run node scripts/shadow-mcp.mjs and read the error'); }
  if (HOOK_NODE !== 'node') console.log(`! "node" on PATH is not this Node; hooks call ${NODE} directly.`);
  const { directory } = await import('./shadow-core.mjs');
  let chats = [];
  try { chats = await directory({ fresh: true }); }
  catch (e) { bad++; console.log(`✗ cannot read chat stores: ${e.message}`); }
  for (const [id, a] of found) {
    const n = chats.filter(e => e.app === id && e.title).length;
    console.log(`\n${a.label}: ${n} chat title(s) found`);
    let items;
    try { items = a.check(); }
    catch (e) {
      bad++;
      console.log(`  ✗ check failed: ${e.message}`);
      console.log('      fix: repair or restore that config file (a .bak-shadow backup may exist), then run --check again');
      continue;
    }
    for (const [what, pass, fix] of items) {
      console.log(`  ${pass ? '✓' : '✗'} ${what}`);
      if (!pass) { bad++; console.log(`      fix: ${fix}`); }
    }
  }
  console.log(bad ? `\n${bad} item(s) need attention.` : '\nAll good.');
} else {
  for (const [, a] of mode === 'install' ? found : Object.entries(apps)) {
    try { a[mode](); console.log(`✓ ${a.label}: ${mode === 'install' ? 'installed' : 'removed'}`); }
    catch (e) { bad++; console.log(`✗ ${a.label}: ${e.message}`); }
  }
  if (mode === 'install') {
    console.log('\nNext:');
    console.log('  1. Restart the apps (and open new Claude chats) so they load the shadow MCP server.');
    if (apps.codex.present()) console.log('  2. Codex: Settings > Hooks > "Trust all" for the 4 Shadow hooks (lets mail reach a busy chat).');
    console.log('  3. Run: node scripts/install.mjs --check');
  }
}
if (mode !== 'doctor') process.exitCode = bad ? 1 : 0;
