// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Installer test in a fake home folder: never touches the real app configs.
//   node tests/installtest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const INSTALL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'install.mjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-home-'));
const f = (...p) => path.join(home, ...p);
const put = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof data === 'string' ? data : JSON.stringify(data, null, 2)); };
const json = p => JSON.parse(fs.readFileSync(p, 'utf8'));

// An existing setup with other people's entries that must survive install and uninstall.
put(f('.claude.json'), { numStartups: 3, mcpServers: { other: { command: 'x' }, ui_nexus_agent: { command: 'old' } } });
put(f('.claude', 'settings.json'), { theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo other' }] }] } });
put(f('.codex', 'config.toml'), "model = 'gpt'\n\n[mcp_servers.other]\ncommand = 'x'\n\n# BEGIN UI_NEXUS_AGENT\n[mcp_servers.ui_nexus_agent]\ncommand = 'old'\n# END UI_NEXUS_AGENT\n");
put(f('.codex', 'hooks.json'), { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] }] } });
put(f('.gemini', 'antigravity', 'annotations', 'x.pbtxt'), 'title: "Test chat"\n');
put(f('.gemini', 'config', 'config.json'), { userSettings: { a: 1 }, sidecars: { other: { enabled: true, projectId: 'p1', schemaVersion: 1 }, 'ui-nexus-agent': { enabled: true, projectId: 'legacy-p', schemaVersion: 1 } } });
put(f('.gemini', 'config', 'mcp_config.json'), { mcpServers: { other: { command: 'x' }, ui_nexus_agent: { command: 'old' } } });
put(f('.gemini', 'config', 'projects', 'legacy-p.json'), { id: 'legacy-p' });
put(f('.gemini', 'config', 'sidecars', 'ui-nexus-agent', 'sidecar.json'), { command: 'old' });
// OpenCode: v2 mcp.servers shape, other flat mcp entries, a legacy flat shadow entry, plus jsonc that must stay untouched.
const ocJson = f('.config', 'opencode', 'opencode.json');
const ocJsonc = f('.config', 'opencode', 'opencode.jsonc');
put(ocJson, { theme: 'x', mcp: {
  other: { type: 'local', command: ['x'] },
  shadow: { type: 'local', command: ['legacy-old'] },
  ui_nexus_agent: { type: 'local', command: ['old'] },
  servers: { browse: { type: 'local', command: ['y'] }, ui_nexus_agent: { type: 'local', command: ['old'] } },
} });
put(ocJsonc, '// keep me\n{"mcp":{"servers":{"other2":{"type":"local","command":["z"]}}}}\n');
// OpenCode SQLite store with one v2 session and one legacy session.
const ocDb = f('.local', 'share', 'opencode', 'opencode.db');
fs.mkdirSync(path.dirname(ocDb), { recursive: true });
{
  const db = new DatabaseSync(ocDb);
  db.exec(`CREATE TABLE session_v2 (id TEXT PRIMARY KEY, title TEXT, directory TEXT, time_updated INTEGER, time_archived INTEGER, parent_id TEXT);
    CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, title TEXT, time_created INTEGER, time_updated INTEGER);`);
  db.prepare('INSERT INTO session_v2 VALUES (?,?,?,?,?,?)').run('oc1', 'OpenCode test chat', '/proj', Date.now(), null, null);
  db.close();
}

const env = { ...process.env, USERPROFILE: home, HOME: home, LOCALAPPDATA: f('AppData', 'Local'), APPDATA: f('AppData', 'Roaming'),
  XDG_CONFIG_HOME: f('.config'), XDG_DATA_HOME: f('.local', 'share'), XDG_STATE_HOME: f('.local', 'state'), XDG_CACHE_HOME: f('.cache') };
for (const k of ['OPENCODE_DB', 'OPENCODE_CONFIG_DIR', 'SHADOW_DATA_DIR', 'SHADOW_OPENCODE_DB', 'SHADOW_OPENCODE_CONFIG_DIR', 'SHADOW_CLAUDE_DIRS', 'SHADOW_CODEX_INDEX', 'SHADOW_AGY_DIR']) delete env[k];
const run = (...args) => spawnSync(process.execPath, [INSTALL, ...args], { env, encoding: 'utf8' });
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };

const first = run();
run(); // twice: must not duplicate anything
check(first.status === 0, 'install succeeds for all four apps');
const s = json(f('.claude', 'settings.json'));
check(s.theme === 'dark' && s.hooks.Stop.length === 2 && s.hooks.SessionStart.length === 1 && s.hooks.Stop[1].hooks[0].asyncRewake, 'Claude hooks added once, other hooks kept');
check(json(f('.claude.json')).mcpServers.shadow && !json(f('.claude.json')).mcpServers.ui_nexus_agent && json(f('.claude.json')).numStartups === 3, 'Claude MCP server added, rest of ~/.claude.json kept');
const toml = fs.readFileSync(f('.codex', 'config.toml'), 'utf8');
check(toml.split('# BEGIN SHADOW').length === 2 && !toml.includes('UI_NEXUS_AGENT') && toml.includes("[mcp_servers.other]") && toml.includes('SHADOW_APP'), 'Codex MCP block written once, other config kept');
const ch = json(f('.codex', 'hooks.json')).hooks;
check(ch.PostToolUse.length === 2 && ch.PostToolUse[1].matcher === '.*' && ['UserPromptSubmit', 'Stop', 'Interrupt'].every(e => ch[e].length === 1), 'Codex hooks added once, other hooks kept');
const cfg = json(f('.gemini', 'config', 'config.json'));
const sc = cfg.sidecars['shadow'];
check(cfg.userSettings.a === 1 && cfg.sidecars.other && !cfg.sidecars['ui-nexus-agent'] && !fs.existsSync(f('.gemini', 'config', 'projects', 'legacy-p.json')) && !fs.existsSync(f('.gemini', 'config', 'sidecars', 'ui-nexus-agent', 'sidecar.json')) && !json(f('.gemini', 'config', 'mcp_config.json')).mcpServers.ui_nexus_agent && sc?.enabled && fs.existsSync(f('.gemini', 'config', 'projects', `${sc.projectId}.json`))
  && json(f('.gemini', 'config', 'sidecars', 'shadow', 'sidecar.json')).args[1] === 'agy-deliver', 'Antigravity sidecar registered with its own project');
const oc = json(ocJson).mcp;
const ocEntry = oc.servers?.shadow;
check(oc.other?.command?.[0] === 'x' && oc.servers.browse?.command?.[0] === 'y' && ocEntry?.type === 'local'
  && ocEntry.command?.[1]?.endsWith('/scripts/shadow-mcp.mjs') && ocEntry.environment?.SHADOW_APP === 'opencode' && !oc.shadow && !oc.ui_nexus_agent && !oc.servers.ui_nexus_agent,
  'OpenCode MCP server added under mcp.servers, legacy flat entry replaced, others kept');
check(fs.lstatSync(f('.config', 'opencode', 'skills', 'shadow')).isSymbolicLink() && fs.readFileSync(ocJsonc, 'utf8').includes('keep me'),
  'OpenCode skill linked and opencode.jsonc untouched');
check(['.claude/skills', '.codex/skills', '.gemini/config/skills', '.config/opencode/skills'].every(d => fs.lstatSync(f(d, 'shadow')).isSymbolicLink()), 'skill linked into all four apps');
check(fs.existsSync(f('.claude', 'settings.json.bak-shadow')) && json(f('.claude', 'settings.json.bak-shadow')).hooks.SessionStart === undefined
  && fs.existsSync(`${ocJson}.bak-shadow`) && json(`${ocJson}.bak-shadow`).mcp.servers.shadow === undefined, 'original configs backed up');

// Codex trust: a record left from an older hook at the same position is dropped; a valid one survives a rerun.
const hooksKey = ev => `[hooks.state.'${f('.codex', 'hooks.json')}:${ev}:0:0']`;
const tomlPath = f('.codex', 'config.toml');
fs.appendFileSync(tomlPath, `\n${hooksKey('stop')}\ntrusted_hash = "sha256:valid"\n`);
run();
check(fs.readFileSync(tomlPath, 'utf8').includes(hooksKey('stop')), 'rerun keeps a trust record for an unchanged hook');
const hj = json(f('.codex', 'hooks.json'));
hj.hooks.Stop[0].hooks[0].timeout = 99; // an older version of our hook at that position
fs.writeFileSync(f('.codex', 'hooks.json'), JSON.stringify(hj));
run();
check(!fs.readFileSync(tomlPath, 'utf8').includes(hooksKey('stop')), 'trust record of a replaced hook is dropped');

const chk = run('--check');
check(/✓ Node .*MCP server starts/.test(chk.stdout) && /✗ hooks trusted in Codex/.test(chk.stdout) && /1 chat title/.test(chk.stdout)
  && /OpenCode: 1 chat title\(s\) found/.test(chk.stdout) && /✓ MCP server in opencode\.json \(mcp\.servers\.shadow\)/.test(chk.stdout),
  '--check reports each item, including OpenCode and untrusted Codex hooks');

// --doctor: a full health check on a fake install, then with the common problems it must catch.
const hooksFile = f('.codex', 'hooks.json');
const snake = { UserPromptSubmit: 'user_prompt_submit', PostToolUse: 'post_tool_use', Stop: 'stop', Interrupt: 'interrupt' };
{
  // Trust all four hooks the way Codex does, so install --check passes inside the doctor test.
  const hooks = json(hooksFile).hooks;
  let toml = fs.readFileSync(tomlPath, 'utf8');
  for (const [ev, sn] of Object.entries(snake)) {
    const g = (hooks[ev] || []).findIndex(gr => gr.hooks?.some(h => String(h.command).includes('shadow.mjs')));
    if (g < 0) continue;
    const h = hooks[ev][g].hooks.findIndex(x => String(x.command).includes('shadow.mjs'));
    const key = `${hooksFile}:${sn}:${g}:${h}`;
    if (!toml.includes(`[hooks.state.'${key}']`)) toml += `\n[hooks.state.'${key}']\ntrusted_hash = "sha256:ok"\n`;
  }
  fs.writeFileSync(tomlPath, toml);
}
const doctorData = f('.local', 'share', 'shadow-doctor-data');
fs.mkdirSync(doctorData, { recursive: true });
const doctorEnv = { ...env, SHADOW_DATA_DIR: doctorData };
const doctorRun = extraEnv => spawnSync(process.execPath, [INSTALL, '--doctor'], { env: { ...doctorEnv, ...extraEnv }, encoding: 'utf8' });
const sidecarLog = path.join(doctorData, 'agy-deliver.log');
fs.writeFileSync(sidecarLog, JSON.stringify({ at: new Date(Date.now() + 5000).toISOString(), event: 'start', pid: 1, env_ok: true }) + '\n');
const healthy = doctorRun();
check(healthy.status === 0 && /✓ Node /.test(healthy.stdout) && /✓ MCP server starts/.test(healthy.stdout)
  && /✓ OpenCode: 1 chat title/.test(healthy.stdout) && /✓ install --check: every item passes/.test(healthy.stdout)
  && /✓ presence: none/.test(healthy.stdout) && /✓ locks: none stale/.test(healthy.stdout)
  && /✓ secret\.key: not created yet/.test(healthy.stdout) && /✓ logs: no recent errors/.test(healthy.stdout)
  && /All good\./.test(healthy.stdout), '--doctor passes on a healthy fake install');

const deadPid = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid;
const nowIso = new Date().toISOString();
fs.mkdirSync(path.join(doctorData, 'presence'), { recursive: true });
fs.writeFileSync(path.join(doctorData, 'presence', 'name_dead.json'), JSON.stringify({ pid: deadPid, token: 'x', state: 'working', task: null, heartbeat: Date.now(), until: Date.now() + 60000 }));
fs.writeFileSync(path.join(doctorData, 'agy-deliver.lock'), String(deadPid));
fs.mkdirSync(path.join(doctorData, 'claude-watch'), { recursive: true });
fs.writeFileSync(path.join(doctorData, 'claude-watch', 'codex_x.pid'), String(deadPid));
fs.mkdirSync(path.join(doctorData, 'mail', 'name_x'), { recursive: true });
fs.writeFileSync(path.join(doctorData, 'mail', 'name_x', 'wake.lock'), String(deadPid));
fs.mkdirSync(path.join(doctorData, 'codex-busy'), { recursive: true });
const oldMark = path.join(doctorData, 'codex-busy', 'oldthread');
fs.writeFileSync(oldMark, String(Date.now() - 31 * 60e3));
const oldTime = (Date.now() - 31 * 60e3) / 1000;
fs.utimesSync(oldMark, oldTime, oldTime);
const secretPath = path.join(doctorData, 'secret.key');
let secretModeSet = false;
if (process.platform !== 'win32') {
  fs.writeFileSync(secretPath, 'a'.repeat(64) + '\n', { mode: 0o600 });
  fs.chmodSync(secretPath, 0o644);
  secretModeSet = true;
}
fs.writeFileSync(path.join(doctorData, 'wake.log'), JSON.stringify({ at: nowIso, key: 'codex:x', n: 1, ok: false, code: 1, out: 'boom' }) + '\n');
fs.writeFileSync(path.join(doctorData, 'auth.log'), JSON.stringify({ at: nowIso, key: 'name:x', name: 'a.json', reason: 'invalid-hmac' }) + '\n');
fs.writeFileSync(path.join(doctorData, 'loop.log'), JSON.stringify({ at: nowIso, event: 'stopped', hops: 13 }) + '\n');
fs.appendFileSync(sidecarLog, JSON.stringify({ at: nowIso, event: 'error', error: 'boom' }) + '\n');
const sick = doctorRun();
check(sick.status === 1 && /✗ stale presence: name_dead\.json/.test(sick.stdout)
  && /✗ stale Antigravity sidecar lock/.test(sick.stdout) && /✗ stale Claude watch lock/.test(sick.stdout)
  && /✗ stale wake lock/.test(sick.stdout) && /✗ stale Codex busy mark: codex-busy[\\/]oldthread/.test(sick.stdout)
  && (secretModeSet ? /✗ secret\.key permissions are 644/.test(sick.stdout) && /chmod 600/.test(sick.stdout) : true)
  && /✗ wake\.log: 1 recent failed wake/.test(sick.stdout) && /✗ agy-deliver\.log: 1 recent sidecar error/.test(sick.stdout)
  && /✗ auth\.log: 1 quarantined\/invalid/.test(sick.stdout) && /✗ loop\.log: 1 loop-guard/.test(sick.stdout)
  && (sick.stdout.match(/fix:/g) || []).length >= 8,
  '--doctor reports stale presence, locks, busy marks, secret permissions and error logs with fix hints');
fs.writeFileSync(secretPath, 'abc');
const shortSecret = doctorRun();
check(shortSecret.status === 1 && /✗ secret\.key is too short/.test(shortSecret.stdout), '--doctor rejects a too-short secret.key');
fs.rmSync(path.join(doctorData, 'presence'), { recursive: true, force: true });
fs.rmSync(secretPath, { force: true });
fs.rmSync(path.join(doctorData, 'agy-deliver.lock'), { force: true });
fs.rmSync(path.join(doctorData, 'claude-watch'), { recursive: true, force: true });
fs.rmSync(path.join(doctorData, 'mail'), { recursive: true, force: true });
fs.rmSync(path.join(doctorData, 'codex-busy'), { recursive: true, force: true });
for (const n of ['wake.log', 'auth.log', 'loop.log']) fs.writeFileSync(path.join(doctorData, n), '');
fs.writeFileSync(sidecarLog, JSON.stringify({ at: new Date(Date.now() + 5000).toISOString(), event: 'start', pid: 1, env_ok: true }) + '\n');
const cleanAgain = doctorRun();
check(cleanAgain.status === 0 && /All good\./.test(cleanAgain.stdout), '--doctor passes again after the issues are cleared');

// A corrupt OpenCode database must be reported, not crash the doctor.
const badDocHome = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-baddoc-'));
const putBad = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
putBad(path.join(badDocHome, '.config', 'opencode', 'opencode.json'), '{}');
putBad(path.join(badDocHome, '.local', 'share', 'opencode', 'opencode.db'), 'not a sqlite database');
const badDoc = spawnSync(process.execPath, [INSTALL, '--doctor'], {
  env: { ...env, HOME: badDocHome, USERPROFILE: badDocHome,
    XDG_CONFIG_HOME: path.join(badDocHome, '.config'), XDG_DATA_HOME: path.join(badDocHome, '.local', 'share'),
    XDG_STATE_HOME: path.join(badDocHome, '.local', 'state'), XDG_CACHE_HOME: path.join(badDocHome, '.cache'),
    SHADOW_DATA_DIR: path.join(badDocHome, 'shadow-data') }, encoding: 'utf8',
});
check(badDoc.status === 1 && /✗ OpenCode store unreadable/.test(badDoc.stdout) && /fix: .*OPENCODE_DB/.test(badDoc.stdout),
  '--doctor reports a corrupt OpenCode database with a fix hint');
try { fs.rmSync(badDocHome, { recursive: true, force: true }); } catch { /* temp only */ }

// Uninstall also removes a legacy flat OpenCode entry left in the config.
const ocBeforeUninstall = json(ocJson);
ocBeforeUninstall.mcp.shadow = { type: 'local', command: ['legacy-again'] };
fs.writeFileSync(ocJson, JSON.stringify(ocBeforeUninstall, null, 2));
const un = run('--uninstall');
check(un.status === 0, 'uninstall succeeds');
const s2 = json(f('.claude', 'settings.json')), ch2 = json(f('.codex', 'hooks.json')).hooks, cfg2 = json(f('.gemini', 'config', 'config.json'));
check(s2.hooks.Stop.length === 1 && !s2.hooks.SessionStart && !json(f('.claude.json')).mcpServers.shadow && json(f('.claude.json')).mcpServers.other,
  'Claude back to its own entries');
check(!fs.readFileSync(f('.codex', 'config.toml'), 'utf8').includes('SHADOW') && ch2.PostToolUse.length === 1 && !ch2.Stop, 'Codex back to its own entries');
check(!cfg2.sidecars['shadow'] && cfg2.sidecars.other && cfg2.userSettings.a === 1, 'Antigravity sidecar unregistered, other sidecars kept');
check(!fs.existsSync(f('.gemini', 'config', 'sidecars', 'shadow')) && fs.readdirSync(f('.gemini', 'config', 'projects')).length === 0, 'Antigravity sidecar folder and project removed');
check(!json(f('.gemini', 'config', 'mcp_config.json')).mcpServers.shadow && json(f('.gemini', 'config', 'mcp_config.json')).mcpServers.other, 'Antigravity MCP server removed, others kept');
const oc2 = json(ocJson).mcp;
check(oc2.other?.command?.[0] === 'x' && oc2.servers.browse?.command?.[0] === 'y' && !oc2.servers.shadow && !oc2.shadow
  && fs.readFileSync(ocJsonc, 'utf8').includes('keep me'), 'OpenCode entries (servers + legacy flat) removed, others kept, jsonc untouched');
check(['.claude/skills', '.codex/skills', '.gemini/config/skills', '.config/opencode/skills'].every(d => !fs.existsSync(f(d, 'shadow')))
  && fs.existsSync(path.join(path.dirname(INSTALL), 'shadow.mjs')), 'skill links removed, repo untouched');

// --check reports a corrupt config file and continues instead of crashing.
const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-broken-'));
fs.mkdirSync(path.join(broken, '.claude'), { recursive: true });
fs.writeFileSync(path.join(broken, '.claude', 'settings.json'), '{broken');
fs.writeFileSync(path.join(broken, '.claude.json'), '{}');
const brokenRun = spawnSync(process.execPath, [INSTALL, '--check'], {
  env: { ...env, HOME: broken, USERPROFILE: broken, XDG_CONFIG_HOME: path.join(broken, '.config'), XDG_DATA_HOME: path.join(broken, '.local', 'share'),
    XDG_STATE_HOME: path.join(broken, '.local', 'state'), XDG_CACHE_HOME: path.join(broken, '.cache') }, encoding: 'utf8',
});
check(brokenRun.status === 1 && /is not valid JSON/.test(brokenRun.stdout) && /fix: repair or restore/.test(brokenRun.stdout) && !/\bat Object\./.test(brokenRun.stderr),
  '--check reports a corrupt config instead of crashing');
try { fs.rmSync(broken, { recursive: true, force: true }); } catch { /* temp only */ }

try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* temp only */ }
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
