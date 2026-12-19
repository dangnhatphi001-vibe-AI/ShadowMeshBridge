// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Shadow doctor: read-only health check for Node, chat stores, the MCP
// server, install --check, presence, locks, secret.key and recent error logs.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_PLATFORMS, isWindows } from './platform.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MCP = path.join(here, 'shadow-mcp.mjs');
const INSTALL = path.join(here, 'install.mjs');
const RECENT_MS = 24 * 3600e3;

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// Start the MCP server and request its tool list (used by --check and doctor).
export function mcpHandshake({ timeoutMs = 8000 } = {}) {
  return new Promise(res => {
    let c;
    try {
      c = spawn(process.execPath, [MCP], { env: { ...process.env, SHADOW_APP: 'codex' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch { res(false); return; }
    let buf = '', done = false;
    const finish = ok => {
      if (done) return; done = true; clearTimeout(t);
      try { c.kill(); } catch { /* already gone */ }
      res(ok);
    };
    const t = setTimeout(() => finish(false), timeoutMs);
    c.stdin.on('error', () => {});
    c.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const s = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(s); } catch { continue; }
        if (m?.id === 2) finish(m.result?.tools?.length >= 6 && m.result.tools.some(x => x.name === 'shadow_send'));
      }
    });
    c.on('error', () => finish(false));
    c.on('exit', () => finish(false));
    try {
      c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'doctor', version: '1' } } }) + '\n');
      c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    } catch { finish(false); }
  });
}

function parseLines(raw) {
  const out = [];
  for (const line of raw.split('\n').slice(-200)) {
    const s = line.trim(); if (!s) continue;
    try { out.push(JSON.parse(s)); } catch { /* ignore junk lines */ }
  }
  return out;
}
const isRecent = (e, now = Date.now()) => {
  const t = Date.parse(e?.at || '');
  return !Number.isFinite(t) || now - t <= RECENT_MS;
};

export async function doctor() {
  const core = await import('./shadow-core.mjs');
  const DATA = core.DATA;
  let bad = 0;
  const ok = label => console.log(`✓ ${label}`);
  const fail = (label, fix) => { bad++; console.log(`✗ ${label}`); if (fix) console.log(`      fix: ${fix}`); };
  const note = s => console.log(`  ${s}`);
  const rel = p => path.relative(DATA, p) || p;

  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 24) ok(`Node ${process.versions.node}`);
  else fail(`Node ${process.versions.node} is older than 24`, 'install Node.js 24 or newer');
  if (!SUPPORTED_PLATFORMS.includes(process.platform)) console.log(`! ${process.platform} is untested (supported: ${SUPPORTED_PLATFORMS.join(', ')})`);

  if (await mcpHandshake()) ok('MCP server starts and lists its tools');
  else fail('MCP server does not start', 'run node scripts/shadow-mcp.mjs and read the error');

  let chats = [];
  try {
    chats = await core.directory({ fresh: true });
    ok(`chat stores readable (${chats.filter(e => e.title).length} chat title(s))`);
  } catch (e) { fail(`chat stores: ${e.message}`, 'check the app stores or SHADOW_* path overrides'); }
  for (const app of ['claude', 'codex', 'agy']) {
    ok(`${core.APP_LABEL[app]}: ${chats.filter(e => e.app === app && e.title).length} chat title(s)`);
  }
  const oc = await core.opencodeStoreInfo().catch(e => ({ path: '', exists: false, ok: false, error: e.message, sessions: 0 }));
  if (!oc.path) ok('OpenCode: store disabled (memory)');
  else if (!oc.exists) ok(`OpenCode: no store yet (${oc.path})`);
  else if (oc.ok) ok(`OpenCode: ${oc.sessions} chat title(s) (${oc.path})`);
  else fail(`OpenCode store unreadable: ${oc.path} (${oc.error})`, 'close OpenCode and check that file, or set OPENCODE_DB / SHADOW_OPENCODE_DB to the real database');

  const chk = spawnSync(process.execPath, [INSTALL, '--check'], { env: process.env, encoding: 'utf8', timeout: 90000 });
  const chkOut = `${chk.stdout || ''}\n${chk.stderr || ''}`;
  if (chk.status === 0) ok('install --check: every item passes');
  else {
    const failed = chkOut.split('\n').map(l => l.trim()).filter(l => l.startsWith('✗'));
    if (failed.length) {
      fail(`install --check: ${failed.length} item(s) need attention`, 'run node scripts/install.mjs, then node scripts/install.mjs --check; apply any remaining fix lines');
      for (const l of failed.slice(0, 10)) note(l);
    } else {
      fail(`install --check failed (${chk.error?.message || `exit ${chk.status}`})`, 'run node scripts/install.mjs and read its output');
    }
  }

  const pres = await core.presenceEntries().catch(e => { fail(`presence: ${e.message}`, `check ${path.join(DATA, 'presence')}`); return null; });
  if (pres) {
    const stale = pres.filter(e => !e.live);
    if (!stale.length) ok(pres.length ? `presence: ${pres.length} live entr${pres.length === 1 ? 'y' : 'ies'}` : 'presence: none');
    else {
      for (const e of stale) {
        fail(`stale presence: ${e.file} (${e.key}, state ${e.state}${e.pid ? `, pid ${e.pid}` : ''})`,
          `delete ${path.join(DATA, 'presence', e.file)} (list all with node scripts/shadow.mjs status --all)`);
      }
    }
  }

  const lockProblems = [];
  let activeLocks = 0;
  const checkPidLock = async (label, file) => {
    let raw;
    try { raw = (await fsp.readFile(file, 'utf8')).trim(); } catch { return; }
    const pid = Number(raw);
    if (Number.isInteger(pid) && alive(pid)) { activeLocks++; return; }
    lockProblems.push([`stale ${label}: ${rel(file)} (pid ${raw || '?'} is not running)`, `delete ${file}`]);
  };
  await checkPidLock('Antigravity sidecar lock', path.join(DATA, 'agy-deliver.lock'));
  {
    let ents = [];
    try { ents = await fsp.readdir(path.join(DATA, 'claude-watch'), { withFileTypes: true }); } catch { /* absent */ }
    for (const e of ents) if (e.isFile() && e.name.endsWith('.pid')) await checkPidLock('Claude watch lock', path.join(DATA, 'claude-watch', e.name));
  }
  {
    let ents = [];
    try { ents = await fsp.readdir(path.join(DATA, 'mail'), { withFileTypes: true }); } catch { /* absent */ }
    for (const e of ents) if (e.isDirectory()) await checkPidLock('wake lock', path.join(DATA, 'mail', e.name, 'wake.lock'));
  }
  let busy = [];
  try { busy = await core.codexBusyEntries(); } catch { /* absent */ }
  for (const b of busy) {
    const file = path.join(DATA, 'codex-busy', b.file);
    if (b.invalid) lockProblems.push([`unreadable Codex busy mark: ${rel(file)}`, `delete ${file}`]);
    else if (b.busy) activeLocks++;
    else lockProblems.push([`stale Codex busy mark: ${rel(file)} (${b.pid ? `pid ${b.pid} is not running` : 'heartbeat expired'})`,
      `delete ${file} (stale marks stop counting after 10 min; old plain marks after 30 min)`]);
  }
  if (lockProblems.length) for (const [label, fix] of lockProblems) fail(label, fix);
  else ok(activeLocks ? `locks: none stale (${activeLocks} active)` : 'locks: none stale');

  const secFile = path.join(DATA, 'secret.key');
  let secStat = null; try { secStat = await fsp.stat(secFile); } catch { /* missing */ }
  if (!secStat) ok('secret.key: not created yet (the first send creates it)');
  else {
    const raw = (await fsp.readFile(secFile, 'utf8').catch(() => '')).trim();
    const mode = secStat.mode & 0o777;
    if (raw.length < 32) fail(`secret.key is too short (${raw.length} chars, need 32+)`, 'restore data/secret.key from backup; do not replace it while old messages exist');
    else if (!isWindows() && mode !== 0o600 && mode !== 0o400) fail(`secret.key permissions are ${mode.toString(8)} (should be 600)`, `chmod 600 ${secFile}`);
    else ok(`secret.key ok (${raw.length} chars${isWindows() ? '' : `, mode ${mode.toString(8)}`})`);
  }

  const logIssues = [];
  const readLog = async name => { try { return await fsp.readFile(path.join(DATA, name), 'utf8'); } catch { return null; } };
  const wakeRaw = await readLog('wake.log');
  if (wakeRaw !== null) {
    const bads = parseLines(wakeRaw).filter(e => isRecent(e) && e.ok === false);
    if (bads.length) logIssues.push([`wake.log: ${bads.length} recent failed wake(s) (last: ${String(bads[bads.length - 1].out || '').slice(0, 120)})`,
      'check the target app CLI / SHADOW_*_EXE; undelivered mail stays in the inbox']);
  }
  const agyRaw = await readLog('agy-deliver.log');
  if (agyRaw !== null) {
    const bads = parseLines(agyRaw).filter(e => isRecent(e) && ['error', 'fail', 'uncaught', 'unhandled', 'watch-failed'].includes(e.event));
    if (bads.length) logIssues.push([`agy-deliver.log: ${bads.length} recent sidecar error(s)`, 'restart Antigravity; if it repeats read data/agy-deliver.log']);
  }
  const authRaw = await readLog('auth.log');
  if (authRaw !== null) {
    const bads = parseLines(authRaw).filter(e => isRecent(e));
    if (bads.length) logIssues.push([`auth.log: ${bads.length} quarantined/invalid message(s)`,
      `inspect ${path.join(DATA, 'quarantine')}; if data/secret.key changed, restore it from backup`]);
  }
  const loopRaw = await readLog('loop.log');
  if (loopRaw !== null) {
    const bads = parseLines(loopRaw).filter(e => isRecent(e) && ['stopped', 'wake-suppressed'].includes(e.event));
    if (bads.length) logIssues.push([`loop.log: ${bads.length} loop-guard event(s)`, 'check agent prompts for an infinite reply loop; wakes are throttled and stops are logged']);
  }
  if (logIssues.length) for (const [label, fix] of logIssues) fail(label, fix);
  else ok('logs: no recent errors');

  if (bad) { console.log(`\n${bad} item(s) need attention.`); return 1; }
  console.log('\nAll good.');
  return 0;
}
