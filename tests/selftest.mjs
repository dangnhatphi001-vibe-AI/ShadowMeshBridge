// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Isolated self-test: fake chat stores + fake Antigravity binary, never touches real chats.
//   node tests/selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'scripts', 'shadow.mjs');
const MCP = path.join(here, '..', 'scripts', 'shadow-mcp.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-test-'));
// Isolate every store (including OpenCode XDG dirs) so real app data is never read.
const dataDir = path.join(tmp, 'data');
const xdg = { config: path.join(tmp, 'xdg-config'), data: path.join(tmp, 'xdg-data'), state: path.join(tmp, 'xdg-state'), cache: path.join(tmp, 'xdg-cache') };
for (const d of [dataDir, xdg.config, xdg.data, xdg.state, xdg.cache]) fs.mkdirSync(d, { recursive: true });
for (const k of ['OPENCODE_DB', 'OPENCODE_CONFIG_DIR', 'SHADOW_OPENCODE_DB', 'SHADOW_OPENCODE_CONFIG_DIR', 'SHADOW_OPENCODE_DATA_DIR', 'SHADOW_OPENCODE_STATE_DIR', 'SHADOW_OPENCODE_CACHE_DIR']) delete process.env[k];
const agyDir = path.join(tmp, 'annotations');
fs.mkdirSync(agyDir);
const agyId = '11111111-2222-3333-4444-555555555555';
fs.writeFileSync(path.join(agyDir, `${agyId}.pbtxt`), 'title: "Phân tích dữ liệu"\n');
const codexIndex = path.join(tmp, 'codex.jsonl');
fs.writeFileSync(codexIndex, JSON.stringify({ id: 'aaaaaaaa-0000-0000-0000-000000000001', thread_name: 'Kiểm tra bảo mật', updated_at: new Date().toISOString(), model: 'gpt-5-codex', agent: 'explorer' }) + '\n');
const claudeDir = path.join(tmp, 'claude');
const agentapi = path.join(dataDir, 'agentapi');
fs.writeFileSync(agentapi, `require('fs').appendFileSync(${JSON.stringify(path.join(tmp, 'woken.log'))}, JSON.stringify(process.argv.slice(2))+'\\n'); console.log('{}');`);
fs.mkdirSync(path.join(claudeDir, 'claude-code-sessions', 'a'), { recursive: true });
fs.writeFileSync(path.join(claudeDir, 'claude-code-sessions', 'a', 'local_c1.json'), JSON.stringify({ sessionId: 'local_c1', cliSessionId: 'sid-c1', title: 'Phiên Claude thử', lastActivityAt: Date.now(), model: 'claude-opus-4-1', agent: 'reviewer' }));
// Fake OpenCode SQLite store (schema verified on OpenCode 2.6.4): both session_v2 and legacy session.
const ocDbPath = path.join(xdg.data, 'opencode', 'opencode.db');
fs.mkdirSync(path.dirname(ocDbPath), { recursive: true });
{
  const db = new DatabaseSync(ocDbPath);
  db.exec(`CREATE TABLE session_v2 (id TEXT PRIMARY KEY, title TEXT, directory TEXT, time_updated INTEGER, time_archived INTEGER, parent_id TEXT, model TEXT, agent TEXT);
    CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, title TEXT, time_created INTEGER, time_updated INTEGER);`);
  const now = Date.now();
  const v2 = db.prepare('INSERT INTO session_v2 VALUES (?,?,?,?,?,?,?,?)');
  const legacy = db.prepare('INSERT INTO session VALUES (?,?,?,?,?,?)');
  v2.run('s1', 'Phiên OpenCode thử', '/proj/shadow-demo', now, null, null, JSON.stringify({ providerID: 'anthropic', modelID: 'claude-sonnet-4-5' }), 'plan');
  v2.run('same1', 'OpenCode v2 title', '/proj/a', now - 5000, null, null, null, null);
  legacy.run('legacy1', 'p', null, 'OpenCode legacy', now - 20000, now - 10000);
  legacy.run('same1', 'p', null, 'legacy title must lose', now - 20000, now - 33000);
  db.close();
}
// Fake OpenCode and Codex CLIs: the detached waker's cwd is DATA, so node executes DATA/run / DATA/queue.
const opencodeWoken = path.join(tmp, 'opencode-woken.log');
fs.writeFileSync(path.join(dataDir, 'run'), `require('fs').appendFileSync(${JSON.stringify(opencodeWoken)}, JSON.stringify(process.argv.slice(2))+'\\n'); console.log('{}');`);
const codexWoken = path.join(tmp, 'codex-woken.log');
const queueScript = `require('fs').appendFileSync(${JSON.stringify(codexWoken)}, JSON.stringify(process.argv.slice(2))+'\\n'); console.log('queued message');`;
fs.writeFileSync(path.join(dataDir, 'queue'), queueScript);
fs.writeFileSync(path.join(tmp, 'queue'), queueScript); // direct CLI wake from cwd tmp
const env = { ...process.env, HOME: tmp, USERPROFILE: tmp, SHADOW_DATA_DIR: dataDir, SHADOW_AGY_DIR: agyDir,
  SHADOW_CODEX_INDEX: codexIndex, SHADOW_CLAUDE_DIRS: claudeDir, SHADOW_AGY_EXE: process.execPath,
  SHADOW_CODEX_EXE: process.execPath, SHADOW_OPENCODE_EXE: process.execPath,
  XDG_CONFIG_HOME: xdg.config, XDG_DATA_HOME: xdg.data, XDG_STATE_HOME: xdg.state, XDG_CACHE_HOME: xdg.cache };
for (const k of ['OPENCODE_DB', 'OPENCODE_CONFIG_DIR']) delete env[k];
Object.assign(process.env, env); // in-process core imports below see the same fake stores

const run = (args, opts = {}) => new Promise(res => {
  const { env: extraEnv, ...spawnOpts } = opts;
  const c = spawn(process.execPath, [CLI, ...args], { env: { ...env, ...extraEnv }, cwd: tmp, ...spawnOpts });
  let o = ''; c.stdout.on('data', d => { o += d; }); c.on('close', code => { try { res(JSON.parse(o)); } catch { res({ raw: o, code }); } });
});
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };

await run(['name', 'Trợ lý A']);
await run(['name', 'Giao diện B']);

// 1. name lookup across apps, diacritics-insensitive
const f1 = await run(['find', 'phan tich du lieu']);
check(f1.match?.key === `agy:${agyId}`, `find an Antigravity chat by title without accents → ${f1.match?.key}`);
const f2 = await run(['find', 'codex: kiểm tra bảo mật']);
check(f2.match?.key?.startsWith('codex:'), `find a Codex chat by title → ${f2.match?.key}`);
check(f2.match?.model === 'gpt-5-codex' && f2.match?.agent === 'explorer',
  'find reports Codex session model/agent from session_index.jsonl');
const f1c = await run(['find', 'Phiên Claude thử']);
check(f1c.match?.model === 'claude-opus-4-1' && f1c.match?.agent === 'reviewer',
  'find reports Claude session model/agent from claude-code-sessions');

// 1a. OpenCode adapter: reads session_v2 + legacy session (v2 wins), labels, broken DB fallback.
const fOc = await run(['find', 'phien opencode thu']);
check(fOc.match?.key === 'opencode:s1', `find an OpenCode v2 chat by title → ${fOc.match?.key}`);
const fOcLegacy = await run(['find', 'opencode legacy']);
check(fOcLegacy.match?.key === 'opencode:legacy1', `find a legacy OpenCode session → ${fOcLegacy.match?.key}`);
const fOcMerge = await run(['find', 'opencode v2 title']);
check(fOcMerge.match?.key === 'opencode:same1', 'session_v2 title wins when the same id exists in the legacy table');
const ocList = await run(['find']);
check(Array.isArray(ocList) && ocList.find(e => e.key === 'opencode:s1')?.app === 'OpenCode', 'find lists OpenCode chats with the OpenCode label');
const fOcProject = await run(['find', 'opencode: shadow-demo']);
check(fOcProject.match?.key === 'opencode:s1' && fOcProject.match?.directory === '/proj/shadow-demo',
  'find an OpenCode chat by project directory without knowing its title');
check(fOcProject.match?.model === 'anthropic/claude-sonnet-4-5' && fOcProject.match?.agent === 'plan',
  'find reports OpenCode session model/agent from the store');
check(ocList.find(e => e.key === 'opencode:s1')?.model === 'anthropic/claude-sonnet-4-5'
  && ocList.find(e => e.key === 'opencode:s1')?.agent === 'plan',
  'find list reports session model/agent when the store exposes it');
const badXdg = path.join(tmp, 'xdg-bad');
fs.mkdirSync(path.join(badXdg, 'opencode'), { recursive: true });
fs.writeFileSync(path.join(badXdg, 'opencode', 'opencode.db'), 'not a sqlite database');
const badOc = await run(['find', 'phien opencode thu'], { env: { XDG_DATA_HOME: badXdg } });
check(badOc.match === null && /No chat named/.test(badOc.note || ''), 'a corrupt OpenCode DB degrades to no OpenCode chats');

// 1b. non-Latin titles work by title, not only by raw key
await run(['name', '中文聊天']);
const f3 = await run(['find', '中文聊天']);
check(f3.match?.key === 'name:中文聊天', `find a non-Latin title → ${f3.match?.key}`);
const sendCjk = await run(['send', '--me', 'Trợ lý A', '--to', '中文聊天', '--body', 'ni hao', '--no-wake']);
check(sendCjk.sent?.[0]?.key === 'name:中文聊天', 'send to a non-Latin title');
const gotCjk = await run(['inbox', '--me', '中文聊天']);
check(gotCjk.count === 1 && gotCjk.messages?.[0]?.body === 'ni hao', 'non-Latin mailbox delivers');

// 1c. OpenCode delivery: idle wake via `opencode run --session <id> <text>`; missing CLI falls back to inbox.
const toOc = await run(['send', '--me', 'Trợ lý A', '--to', 'Phien OpenCode thu', '--body', 'chao opencode']);
check(toOc.sent?.[0]?.delivery === 'wake' && toOc.sent?.[0]?.key === 'opencode:s1', 'send to an idle OpenCode chat uses the CLI wake path');
let ocWoken = [];
for (let i = 0; i < 60; i++) {
  if (fs.existsSync(opencodeWoken)) { try { ocWoken = fs.readFileSync(opencodeWoken, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { /* half-written */ } }
  if (ocWoken.length) break;
  await new Promise(r => setTimeout(r, 100));
}
check(ocWoken.length === 1 && ocWoken[0][0] === '--session' && ocWoken[0][1] === 's1' && ocWoken[0][2].includes('chao opencode'),
  'OpenCode waker runs `opencode run --session <id> <mail>` once');
check((await run(['inbox', '--me', 'opencode:s1'])).count === 0, 'OpenCode wake consumes the message once');
// Wait for the detached waker to release its lock, or it could take the fallback message next.
const ocWakeLock = path.join(dataDir, 'mail', 'opencode_s1', 'wake.lock');
for (let i = 0; i < 60 && fs.existsSync(ocWakeLock); i++) await new Promise(r => setTimeout(r, 100));
await new Promise(r => setTimeout(r, 200));

// 1d. model/agent pass-through to OpenCode and explicit unsupported-model reporting.
const toOcModel = await run(['send', '--me', 'Trợ lý A', '--to', 'Phien OpenCode thu', '--body', 'chay model nay',
  '--model', 'provider/model#variant', '--agent', 'reviewer']);
check(toOcModel.sent?.[0]?.delivery === 'wake' && toOcModel.sent?.[0]?.model_applied === true
  && toOcModel.sent?.[0]?.agent_applied === true && toOcModel.sent?.[0]?.model_requested === 'provider/model#variant'
  && toOcModel.sent?.[0]?.agent_requested === 'reviewer',
  'OpenCode send reports model_applied/agent_applied true when the CLI wake path is used');
ocWoken = [];
for (let i = 0; i < 60; i++) {
  try { ocWoken = fs.readFileSync(opencodeWoken, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { /* none */ }
  if (ocWoken.length >= 2) break;
  await new Promise(r => setTimeout(r, 100));
}
const ocArgs = ocWoken[1] || [];
const mi = ocArgs.indexOf('--model'), ai = ocArgs.indexOf('--agent');
check(ocWoken.length === 2 && ocArgs[0] === '--session' && ocArgs[1] === 's1'
  && mi === 2 && ocArgs[mi + 1] === 'provider/model#variant'
  && ai === mi + 2 && ocArgs[ai + 1] === 'reviewer' && ocArgs[ai + 2]?.includes('chay model nay'),
  'OpenCode wake passes --model provider/model#variant and --agent <name> through exactly');
const toOcNoWake = await run(['send', '--me', 'Trợ lý A', '--to', 'Phien OpenCode thu', '--body', 'khong danh thuc',
  '--model', 'provider/model#variant', '--no-wake']);
check(toOcNoWake.sent?.[0]?.model_applied === false && /without wake/i.test(toOcNoWake.sent?.[0]?.model_reason || '')
  && toOcNoWake.sent?.[0]?.agent === undefined,
  'unsupported model/agent request reports model_applied:false with a reason instead of silently using defaults');
const toOther = await run(['send', '--me', 'Trợ lý A', '--to', 'Giao diện B', '--body', 'model khac',
  '--model', 'provider/model#variant', '--agent', 'reviewer', '--no-wake']);
check(toOther.sent?.[0]?.model_applied === false && toOther.sent?.[0]?.agent_applied === false
  && /no model selection support/i.test(toOther.sent?.[0]?.model_reason || '')
  && /no agent selection support/i.test(toOther.sent?.[0]?.agent_reason || ''),
  'harness without model/agent capability reports model_applied:false and agent_applied:false with reasons');
const claudeModel = await run(['send', '--me', 'Trợ lý A', '--to', 'Phiên Claude thử', '--body', 'model claude',
  '--model', 'opus', '--no-wake']);
check(claudeModel.sent?.[0]?.model_applied === false && /session model/i.test(claudeModel.sent?.[0]?.model_reason || ''),
  'Claude declares session-level model selection and reports model_applied:false');
await run(['inbox', '--me', 'opencode:s1']);
await run(['inbox', '--me', 'giao dien b']);
await run(['inbox', '--me', 'Phiên Claude thử']);
const ocWakeLock2 = path.join(dataDir, 'mail', 'opencode_s1', 'wake.lock');
for (let i = 0; i < 60 && fs.existsSync(ocWakeLock2); i++) await new Promise(r => setTimeout(r, 100));
await new Promise(r => setTimeout(r, 200));
const ocFallback = await run(['send', '--me', 'Trợ lý A', '--to', 'Phien OpenCode thu', '--body', 'cho luc nao'], { env: { SHADOW_OPENCODE_EXE: path.join(tmp, 'missing-opencode') } });
check(ocFallback.sent?.[0]?.delivery === 'inbox' && /cannot be woken/.test(ocFallback.sent?.[0]?.hint || ''),
  'OpenCode without a CLI falls back to the inbox with a hint');
const ocFallbackInbox = await run(['inbox', '--me', 'opencode:s1']);
check(ocFallbackInbox.count === 1 && ocFallbackInbox.messages?.[0]?.body === 'cho luc nao', 'OpenCode inbox fallback delivers when read');

// 2. live latency: B waits, A sends
const waiter = run(['inbox', '--me', 'Giao diện B', '--wait', '20']);
// Wait until the waiter has actually registered its presence (slow CI machines
// can take longer than a fixed sleep just to start Node).
const waiterPresence = path.join(dataDir, 'presence', 'name_giao-dien-b.json');
let waitPresence = null;
for (let i = 0; i < 100 && !waitPresence; i++) {
  await new Promise(r => setTimeout(r, 100));
  try { waitPresence = JSON.parse(fs.readFileSync(waiterPresence, 'utf8')); } catch { /* not written yet */ }
}
const t0 = Date.now();
const s = await run(['send', '--me', 'Trợ lý A', '--to', 'giao dien b', '--body', 'xin chào']);
const got = await waiter;
const latency = Date.now() - t0;
check(s.sent?.[0]?.delivery === 'live' && got.messages?.[0]?.body === 'xin chào', `instant while waiting: ${latency} ms (including node startup to send)`);
check(waitPresence?.state === 'waiting' && Number.isFinite(waitPresence.heartbeat) && waitPresence.pid > 0 && !fs.existsSync(waiterPresence),
  'waiting inbox holds a live waiting presence with heartbeat, then clears it');

// 2b. presence + task status: CLI set/list/clear, find integration, heartbeat/PID/legacy rules.
const st1 = await run(['status', '--me', 'Trợ lý A', '--state', 'working', '--task', 'dịch tài liệu', '--ttl', '600']);
const entryA = st1.chats?.find(c => c.key === 'name:tro-ly-a');
check(entryA?.state === 'working' && entryA.task === 'dịch tài liệu' && entryA.live === true && entryA.pid === 0 && entryA.heartbeat_age_s >= 0,
  'status sets a TTL presence with state + task');
check((await run(['status'])).chats?.some(c => c.key === 'name:tro-ly-a' && c.state === 'working'), 'status lists live chats');
const fStatus = await run(['find', 'Trợ lý A']);
check(fStatus.match?.status?.state === 'working' && fStatus.match?.status?.task === 'dịch tài liệu', 'find shows a chat live status');
check((await run(['find'])).find(e => e.key === 'name:tro-ly-a')?.status?.state === 'working', 'find list shows live status');
check(/Unknown status state/.test((await run(['status', '--me', 'Trợ lý A', '--state', 'nope'])).error || ''), 'unknown status state is rejected');
check(!(await run(['status', '--me', 'Trợ lý A', '--clear'])).chats?.some(c => c.key === 'name:tro-ly-a'), 'status --clear removes presence');
const pFile = path.join(dataDir, 'presence', 'name_tro-ly-a.json');
fs.mkdirSync(path.dirname(pFile), { recursive: true });
fs.writeFileSync(pFile, JSON.stringify({ pid: process.pid, until: Date.now() + 60000, token: 'legacy' }));
check((await run(['status'])).chats?.some(c => c.key === 'name:tro-ly-a' && c.live), 'legacy {pid,until,token} presence still counts as live');
const deadPid = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid;
fs.writeFileSync(pFile, JSON.stringify({ pid: deadPid, until: Date.now() + 60000, token: 't', state: 'working', heartbeat: Date.now(), task: null }));
const stDead = await run(['status', '--all']);
const deadEntry = stDead.chats?.find(c => c.key === 'name:tro-ly-a');
check(deadEntry && deadEntry.live === false && deadEntry.stale === true, 'presence with a dead PID is stale even with a fresh heartbeat');
fs.writeFileSync(pFile, JSON.stringify({ pid: process.pid, until: Date.now() + 60000, token: 't', state: 'working', heartbeat: Date.now() - 3 * 60e3, task: null }));
check((await run(['status', '--all'])).chats?.find(c => c.key === 'name:tro-ly-a')?.live === false, 'presence whose heartbeat is older than 2 min is stale');
fs.writeFileSync(pFile, JSON.stringify({ pid: process.pid, until: Date.now() + 60000, token: 't', state: 'busy', task: 'test', heartbeat: Date.now() }));
check((await run(['status'])).chats?.find(c => c.key === 'name:tro-ly-a')?.live === true, 'presence with a live PID and fresh heartbeat is live');
fs.unlinkSync(pFile);

// 3. burst: 4 senders × 100 messages, nothing lost, nothing duplicated
const bursts = [];
for (let p = 0; p < 4; p++) bursts.push((async () => {
  for (let i = 0; i < 100; i += 25) await Promise.all(Array.from({ length: 25 }, (_, j) => run(['send', '--me', 'Trợ lý A', '--to', 'Giao diện B', '--body', `p${p}-${i + j}`, '--no-wake'])));
})());
const tb = Date.now();
await Promise.all(bursts);
const burstMs = Date.now() - tb;
const box = await run(['inbox', '--me', 'Giao diện B']);
const bodies = new Set(box.messages?.map(m => m.body));
check(box.count === 100 && box.more === 300 && bodies.size === 100, `burst of 400 messages in ${burstMs} ms, first read got ${box.count}`);
let total = box.count;
for (;;) { const b = await run(['inbox', '--me', 'Giao diện B']); if (!b.count) break; total += b.count; }
check(total === 400, `nothing lost: received ${total}/400`);

// 4. waking an idle Antigravity chat: the sidecar deliverer (fake binary + fake env), burst coalesced
const queued = await run(['send', '--me', 'Trợ lý A', '--to', 'Phân tích dữ liệu', '--body', 'việc 0']);
check(queued.sent?.[0]?.delivery === 'inbox' && queued.sent[0].hint, 'Antigravity closed: message waits, with a clear hint');
const deliverer = spawn(process.execPath, [CLI, 'agy-deliver'], { env: { ...env, ANTIGRAVITY_LS_ADDRESS: 'x', ANTIGRAVITY_CSRF_TOKEN: 'x' }, cwd: path.join(tmp, 'data'), stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
for (let i = 1; i < 3; i++) await run(['send', '--me', 'Trợ lý A', '--to', 'Phân tích dữ liệu', '--body', `việc ${i}`]);
await new Promise(r => setTimeout(r, 2500));
const woken = fs.existsSync(path.join(tmp, 'woken.log')) ? fs.readFileSync(path.join(tmp, 'woken.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
const allText = woken.map(w => w[2]).join('\n');
check(woken.length >= 1 && woken.length <= 3 && woken.every(w => w[0] === 'send-message' && w[1] === agyId) && [0, 1, 2].every(i => allText.includes(`việc ${i}`)),
  `idle chat woken: ${woken.length} wake(s) for 3 messages`);
// a newer sidecar (Antigravity restarted) takes over and the old one leaves by itself
let oldExited = false;
deliverer.on('exit', () => { oldExited = true; });
const deliverer2 = spawn(process.execPath, [CLI, 'agy-deliver'], { env: { ...env, ANTIGRAVITY_LS_ADDRESS: 'y', ANTIGRAVITY_CSRF_TOKEN: 'y' }, cwd: path.join(tmp, 'data'), stdio: 'ignore' });
await new Promise(r => setTimeout(r, 4500));
check(oldExited && deliverer2.exitCode === null, 'Antigravity restarted: the new sidecar takes over, the old one exits');
deliverer.kill(); deliverer2.kill();
const after = await run(['inbox', '--me', `agy:${agyId}`]);
check(after.count === 0, 'woken delivery is not repeated in the inbox');

// 4b. waking an idle Claude chat: asyncRewake hook exits 2 with the mail on stderr
const hookT0 = Date.now();
const hook = new Promise(res => {
  const c = spawn(process.execPath, [CLI, 'claude-watch'], { env, cwd: tmp });
  let err = ''; c.stderr.on('data', d => { err += d; });
  c.on('close', code => res({ code, err, ms: Date.now() - hookT0 }));
  c.stdin.end(JSON.stringify({ session_id: 'sid-c1', hook_event_name: 'Stop' }));
});
await new Promise(r => setTimeout(r, 1200));
const toClaude = await run(['send', '--me', 'Trợ lý A', '--to', 'Phiên Claude thử', '--body', 'dậy đi Claude']);
const woke = await hook;
check(toClaude.sent?.[0]?.delivery === 'wake' && woke.code === 2 && woke.err.includes('dậy đi Claude') && /shadow_reply\(ref="[0-9a-f]{6}"/.test(woke.err),
  `Claude wakes: hook exits 2 with the message (${woke.ms} ms including startup)`);
const again = await run(['inbox', '--me', 'Phiên Claude thử']);
check(again.count === 0, 'message that woke Claude is not repeated');
const ref = (woke.err.match(/ref="([0-9a-f]{6})"/) || [])[1];
const rep = await run(['reply', '--ref', ref, '--body', 'đã dậy']);
const ab = await run(['inbox', '--me', 'Trợ lý A']);
check(rep.sent?.[0]?.key === 'name:tro-ly-a' && ab.messages?.some(m => m.body === 'đã dậy' && m.from.title === 'Phiên Claude thử'), `shadow_reply needs only the ref (${ref}) and reaches the sender`);
console.log('--- message as Claude sees it:\n' + woke.err + '\n---');

// 4c. a busy Codex gets mail inside its turn through hooks, not a queued turn
const cid = 'aaaaaaaa-0000-0000-0000-000000000001';
const hookRun = (ev) => new Promise(res => {
  const c = spawn(process.execPath, [CLI, 'codex-hook'], { env, cwd: tmp });
  let o = ''; c.stdout.on('data', d => { o += d; });
  c.on('close', () => { try { res(JSON.parse(o)); } catch { res(o ? { raw: o } : null); } });
  c.stdin.end(JSON.stringify({ session_id: cid, hook_event_name: ev, turn_id: 't1' }));
});
check(await hookRun('UserPromptSubmit') === null, 'Codex turn starts: hook marks it busy, silent with no mail');
await run(['send', '--me', 'Trợ lý A', '--to', 'Kiểm tra bảo mật', '--body', 'tin gấp giữa lượt']);
await new Promise(r => setTimeout(r, 600));
const mid = await hookRun('PostToolUse');
check(/tin gấp giữa lượt/.test(mid?.hookSpecificOutput?.additionalContext || '') && mid.hookSpecificOutput.hookEventName === 'PostToolUse',
  'busy Codex: message joins the running turn at the next tool call');
await run(['send', '--me', 'Trợ lý A', '--to', 'Kiểm tra bảo mật', '--body', 'tin lúc sắp xong', '--no-wake']);
const end = await hookRun('Stop');
check(end?.decision === 'block' && /tin lúc sắp xong/.test(end.reason), 'Codex turn ends: leftover mail becomes the follow-up prompt, not a queued turn');
check(await hookRun('Stop') === null, 'no mail left: Codex stops normally');
check((await run(['inbox', '--me', `codex:${cid}`])).count === 0, 'hook delivery is not repeated');

// 5. history survives (files on disk)
const h = await run(['history', '--me', 'Trợ lý A', '--with', 'Giao diện B', '--limit', '3']);
check(h.messages?.length === 3 && h.messages.every(m => m.dir === 'sent'), 'history survives on disk');
await run(['name', 'Tự gửi']);
await run(['send', '--me', 'Tự gửi', '--to', 'Tự gửi', '--body', 'self', '--no-wake']);
const selfHistory = await run(['history', '--me', 'Tự gửi']);
check(selfHistory.messages?.length === 1 && selfHistory.messages[0].body === 'self',
  `self-sent message appears once in history (${selfHistory.messages?.length})`);

// 6. MCP handshake + tool call
const mcp = spawn(process.execPath, [MCP], { env: { ...env, SHADOW_APP: 'codex' }, cwd: tmp });
const replies = [];
let buf = '';
mcp.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { replies.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
const rpc = m => mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
rpc({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
rpc({ method: 'notifications/initialized' });
rpc({ id: 2, method: 'tools/list' });
rpc({ id: 3, method: 'tools/call', params: { name: 'shadow_send', arguments: { me: 'Trợ lý A', to: 'Giao diện B', body: 'qua MCP', model: 'm/x#y', agent: 'a1' } } });
rpc({ id: 4, method: 'tools/call', params: { name: 'shadow_send', arguments: { to: 'Giao diện B', body: 'thiếu me' } } });
const waitReply = async (id) => { for (let i = 0; i < 60 && !replies.some(x => x.id === id); i++) await new Promise(r => setTimeout(r, 100)); };
rpc({ id: 5, method: 'tools/call', params: { name: 'shadow_status', arguments: { me: 'Trợ lý A', state: 'busy', task: 'MCP task', ttl_seconds: 300 } } });
await waitReply(5);
rpc({ id: 6, method: 'tools/call', params: { name: 'shadow_find', arguments: { query: 'Trợ lý A' } } });
await waitReply(6);
rpc({ id: 7, method: 'tools/call', params: { name: 'shadow_status', arguments: { me: 'Trợ lý A', clear: true } } });
await waitReply(7);
mcp.stdin.end();
const r = Object.fromEntries(replies.map(x => [x.id, x]));
const toolNames = r[2]?.result?.tools?.map(t => t.name) || [];
check(toolNames.length === 6 && ['shadow_send', 'shadow_reply', 'shadow_inbox', 'shadow_status', 'shadow_find', 'shadow_history'].every(n => toolNames.includes(n)),
  `MCP lists ${toolNames.length} tools including shadow_status`);
const mcpTools = r[2]?.result?.tools || [];
check(mcpTools.every(t => ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'].every(k => typeof t.annotations?.[k] === 'boolean'))
  && mcpTools.find(t => t.name === 'shadow_find')?.annotations?.readOnlyHint === true
  && mcpTools.find(t => t.name === 'shadow_history')?.annotations?.readOnlyHint === true
  && mcpTools.find(t => t.name === 'shadow_send')?.annotations?.openWorldHint === true,
  'MCP tools declare all four annotations');
check(r[1]?.result?.serverInfo?.version === JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8')).version,
  `MCP server version matches package.json (${r[1]?.result?.serverInfo?.version})`);
const mcpSent = JSON.parse(r[3]?.result?.content?.[0]?.text || '{}').sent?.[0];
check(mcpSent?.key === 'name:giao-dien-b', 'MCP sends a message');
check(mcpSent?.model_requested === 'm/x#y' && mcpSent?.model_applied === false && /no model selection support/i.test(mcpSent?.model_reason || '')
  && mcpSent?.agent_requested === 'a1' && mcpSent?.agent_applied === false,
  'MCP shadow_send accepts model/agent and reports unsupported selection');
const sendSchema = r[2]?.result?.tools?.find(t => t.name === 'shadow_send')?.inputSchema?.properties || {};
check('model' in sendSchema && 'agent' in sendSchema, 'MCP shadow_send schema exposes model and agent');
check(r[4]?.result?.isError === true, 'MCP gives a clear error when Codex/Antigravity omit me');
const mcpStatus = JSON.parse(r[5]?.result?.content?.[0]?.text || '{}');
check(mcpStatus.chats?.some(c => c.key === 'name:tro-ly-a' && c.state === 'busy' && c.task === 'MCP task'), 'MCP shadow_status sets and lists status');
const mcpFind = JSON.parse(r[6]?.result?.content?.[0]?.text || '{}');
check(mcpFind.match?.status?.state === 'busy' && mcpFind.match?.status?.task === 'MCP task', 'MCP shadow_find includes live status');
check(!JSON.parse(r[7]?.result?.content?.[0]?.text || '{}').chats?.some(c => c.key === 'name:tro-ly-a'), 'MCP shadow_status clear removes presence');

// 7. mailText keeps the entire delivery under the Windows command-line cap
process.env.SHADOW_DATA_DIR = path.join(tmp, 'data');
const { pathToFileURL } = await import('node:url');
const core = await import(`${pathToFileURL(path.join(here, '..', 'scripts', 'shadow-core.mjs')).href}?captest=${Date.now()}`);
const mkMsg = i => ({ id: `cap-${i}`, at: new Date().toISOString(),
  from: { key: 'name:tro-ly-a', app: 'name', title: 'Trợ lý A' }, to: { key: 'agy:x', app: 'agy', title: 'X' }, body: 'x'.repeat(1000) });
const capped50 = await core.mailText('agy:x', Array.from({ length: 50 }, (_, i) => mkMsg(i)));
check(capped50.length <= 26000 && capped50.includes('shadow_reply(ref='),
  `mailText stays under the 26000-char cap with 50 long messages (${capped50.length}) and keeps the reply line`);
const capped400 = await core.mailText('agy:x', Array.from({ length: 400 }, (_, i) => mkMsg(i)));
check(capped400.length <= 26000 && /more message\(s\) not shown/.test(capped400),
  `mailText stays under the cap with 400 messages (${capped400.length}) and notes the rest`);

// 8. Message authentication: HMAC-signed local mail, tamper quarantine, legacy messages still readable.
await run(['name', 'Hmac A']);
await run(['name', 'Hmac B']);
const hmacKey = 'name:hmac-b';
const hmacBox = path.join(dataDir, 'mail', 'name_hmac-b', 'inbox');
const hmacQuarantine = path.join(dataDir, 'quarantine', 'name_hmac-b');
const authLog = path.join(dataDir, 'auth.log');
const hmacFiles = () => (fs.existsSync(hmacBox) ? fs.readdirSync(hmacBox).filter(n => n.endsWith('.json')) : []);
await run(['send', '--me', 'Hmac A', '--to', 'Hmac B', '--body', 'chính chủ', '--no-wake']);
let hFiles = hmacFiles();
const signedMsg = hFiles.length === 1 ? JSON.parse(fs.readFileSync(path.join(hmacBox, hFiles[0]), 'utf8')) : {};
check(/^v1:[0-9a-f]{64}$/.test(signedMsg.sig || ''), 'send signs the message file with sig="v1:<HMAC-SHA256>"');
check(await core.verifyMessageForTest(signedMsg) === 'valid', 'verifyMessageForTest accepts an intact signed message');
check(await core.verifyMessageForTest({ ...signedMsg, body: 'đã bị sửa' }) === 'invalid', 'verifyMessageForTest rejects a modified body');
check(await core.verifyMessageForTest({ ...signedMsg, hops: 3 }) === 'invalid', 'verifyMessageForTest rejects modified hops');
const { sig: _signedOut, ...legacyLook } = signedMsg;
check(await core.verifyMessageForTest(legacyLook) === 'legacy', 'verifyMessageForTest treats a message without sig as legacy');
fs.writeFileSync(path.join(hmacBox, hFiles[0]), JSON.stringify({ ...signedMsg, body: 'nội dung bị đổi' }));
const gotTampered = await run(['inbox', '--me', 'Hmac B']);
check(gotTampered.count === 0 && gotTampered.messages?.length === 0, 'a tampered message is never delivered');
check(fs.existsSync(path.join(hmacQuarantine, hFiles[0])) && hmacFiles().length === 0, 'tampered message is moved to data/quarantine/<key>/');
const authLines = fs.existsSync(authLog) ? fs.readFileSync(authLog, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
check(authLines.some(l => l.key === hmacKey && l.name === hFiles[0] && l.reason === 'invalid-hmac'),
  'quarantine is logged in data/auth.log with reason invalid-hmac');
await run(['send', '--me', 'Hmac A', '--to', 'Hmac B', '--body', 'xem trộm', '--no-wake']);
hFiles = hmacFiles();
const peekMsg = JSON.parse(fs.readFileSync(path.join(hmacBox, hFiles[0]), 'utf8'));
fs.writeFileSync(path.join(hmacBox, hFiles[0]), JSON.stringify({ ...peekMsg, body: 'bị sửa khi peek' }));
const peekedBad = await run(['inbox', '--me', 'Hmac B', '--peek']);
check(peekedBad.count === 0 && peekedBad.messages?.length === 0 && fs.existsSync(path.join(hmacQuarantine, hFiles[0])),
  'inbox --peek verifies the HMAC too and quarantines tampered mail');
const legacyMsg = { id: 'legacy-000000000000-1-a', at: new Date().toISOString(),
  from: { key: 'name:hmac-a', app: 'name', title: 'Hmac A' }, to: { key: hmacKey, app: 'name', title: 'Hmac B' }, body: 'tin cũ không chữ ký' };
fs.mkdirSync(hmacBox, { recursive: true });
fs.writeFileSync(path.join(hmacBox, `${legacyMsg.id}.json`), JSON.stringify(legacyMsg));
const gotLegacy = await run(['inbox', '--me', 'Hmac B']);
check(gotLegacy.count === 1 && gotLegacy.messages?.[0]?.body === 'tin cũ không chữ ký' && gotLegacy.messages?.[0]?.legacy === true,
  'legacy unsigned message is still delivered and marked legacy');
await run(['send', '--me', 'Hmac A', '--to', 'Hmac B', '--body', 'để lịch sử', '--no-wake']);
hFiles = hmacFiles();
fs.writeFileSync(path.join(hmacBox, hFiles[0]), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(hmacBox, hFiles[0]), 'utf8')), body: 'lịch sử bị sửa' }));
const histB = await run(['history', '--me', 'Hmac B', '--limit', '20']);
check(!histB.messages?.some(m => m.body === 'lịch sử bị sửa' || m.body === 'để lịch sử')
  && histB.messages?.some(m => m.body === 'tin cũ không chữ ký') && fs.existsSync(path.join(hmacQuarantine, hFiles[0])),
  'history skips and quarantines tampered inbox mail, keeps verified/legacy messages');
const secretFile = path.join(dataDir, 'secret.key');
const secretRaw = fs.readFileSync(secretFile, 'utf8').trim();
check(/^[0-9a-f]{64}$/.test(secretRaw), 'secret.key is a 64-hex random key');
if (process.platform !== 'win32') check((fs.statSync(secretFile).mode & 0o777) === 0o600, 'secret.key is created with mode 0600 on POSIX');
const freshData = path.join(tmp, 'fresh-data');
fs.mkdirSync(freshData, { recursive: true });
const codexKey = 'codex:aaaaaaaa-0000-0000-0000-000000000001';
const freshSends = await Promise.all(Array.from({ length: 6 }, (_, i) => run(['send', '--me', codexKey, '--to', codexKey, '--body', `đồng thời ${i}`, '--no-wake'], { env: { SHADOW_DATA_DIR: freshData } })));
check(freshSends.every(s => s.sent?.[0]?.key === codexKey), 'concurrent first sends to a fresh data dir all succeed');
check(/^[0-9a-f]{64}$/.test(fs.readFileSync(path.join(freshData, 'secret.key'), 'utf8').trim()), 'fresh data dir gets one valid secret.key');
const freshInbox = await run(['inbox', '--me', codexKey], { env: { SHADOW_DATA_DIR: freshData } });
check(freshInbox.count === 6 && !fs.existsSync(path.join(freshData, 'quarantine')) && !fs.existsSync(path.join(freshData, 'auth.log')),
  'all concurrent messages verify against the single shared secret');
await run(['name', 'Chọn A']);
await run(['name', 'Chọn B']);
await run(['send', '--me', 'Chọn A', '--to', 'Chọn B', '--body', 'chọn model', '--model', 'p/m#v', '--agent', 'ag', '--no-wake']);
const selBox = path.join(dataDir, 'mail', 'name_chon-b', 'inbox');
const selFile = path.join(selBox, fs.readdirSync(selBox).find(n => n.endsWith('.json')));
const selMsg = JSON.parse(fs.readFileSync(selFile, 'utf8'));
check(selMsg.model === 'p/m#v' && selMsg.agent === 'ag' && await core.verifyMessageForTest(selMsg) === 'valid',
  'per-message model/agent are stored and covered by the HMAC signature');
check(await core.verifyMessageForTest({ ...selMsg, model: 'other/m#v' }) === 'invalid'
  && await core.verifyMessageForTest({ ...selMsg, agent: 'other' }) === 'invalid',
  'tampering with a message model/agent invalidates its signature');

// 9. Presence rules (unit) + OpenCode store probe.
const nowP = Date.now();
check(core.presenceAlive({ pid: 0, heartbeat: nowP, until: nowP + 5000 }, nowP) === true, 'presenceAlive: pid 0 one-shot status lives for its TTL');
check(core.presenceAlive({ pid: 0, heartbeat: nowP - 10 * 60e3, until: nowP + 5000 }, nowP) === true, 'presenceAlive: pid 0 ignores heartbeat age within TTL');
check(core.presenceAlive({ pid: 0, heartbeat: nowP, until: nowP - 1 }, nowP) === false, 'presenceAlive: expired TTL is stale');
check(core.presenceAlive({ pid: process.pid, heartbeat: nowP, until: nowP + 5000 }, nowP) === true, 'presenceAlive: live pid + fresh heartbeat is live');
check(core.presenceAlive({ pid: process.pid, heartbeat: nowP - 3 * 60e3, until: nowP + 5000 }, nowP) === false, 'presenceAlive: old heartbeat is stale even with a live pid');
check(core.presenceAlive({ pid: deadPid, heartbeat: nowP, until: nowP + 5000 }, nowP) === false, 'presenceAlive: dead pid is stale even with a fresh heartbeat');
check(core.presenceAlive({ pid: process.pid, token: 'old', until: nowP + 5000 }, nowP) === true, 'presenceAlive: legacy presence without heartbeat uses pid');
const ocInfo = await core.opencodeStoreInfo();
check(ocInfo.ok && ocInfo.exists && ocInfo.path === ocDbPath && ocInfo.sessions === 3,
  `opencodeStoreInfo reports the fake OpenCode store (${ocInfo.sessions} sessions)`);

// 10. Loop guards: reply hops stop after 12; wake bursts suppress after 20 and stop after 40.
await run(['name', 'Vòng A']);
await run(['name', 'Vòng B']);
const hopObserved = [];
let hopError = null, hopSent = 0, fromName = 'Vòng A', toName = 'Vòng B';
const firstHop = await core.send({ from: fromName, to: toName, body: 'bắt đầu', wake: false });
check(firstHop.sent?.[0]?.delivery === 'inbox', 'loop chain starts with an inbox message');
for (let i = 1; i <= 13; i++) {
  const box = await core.inbox(toName);
  if (!box.messages?.length) { hopError = new Error(`no message at hop ${i}`); break; }
  hopObserved.push(box.messages[0].hops || 0);
  const text = await core.mailText(box.key, box.messages);
  const ref = (text.match(/ref="([0-9a-f]{6})"/) || [])[1];
  try { await core.reply({ ref, body: `hồi ${i}` }); hopSent++; }
  catch (e) { hopError = e; break; }
  [fromName, toName] = [toName, fromName];
}
check(hopSent === 12 && hopError?.code === 'ELOOP' && /after 12 hops/.test(hopError.message),
  `reply chain stops with ELOOP after 12 hops (sent ${hopSent})`);
check(hopObserved.join(',') === Array.from({ length: 13 }, (_, i) => i).join(','),
  'each reply increments the hop count carried with the message');
const legacyHopMsg = { id: 'legacy-hop-0000001', at: new Date().toISOString(),
  from: { key: 'name:vong-a', app: 'name', title: 'Vòng A' }, to: { key: 'name:vong-b', app: 'name', title: 'Vòng B' }, body: 'không có hops' };
fs.mkdirSync(path.join(dataDir, 'mail', 'name_vong-b', 'inbox'), { recursive: true });
fs.writeFileSync(path.join(dataDir, 'mail', 'name_vong-b', 'inbox', `${legacyHopMsg.id}.json`), JSON.stringify(legacyHopMsg));
const lb = await core.inbox('Vòng B');
const lref = ((await core.mailText(lb.key, lb.messages)).match(/ref="([0-9a-f]{6})"/) || [])[1];
await core.reply({ ref: lref, body: 'hồi legacy' });
const lb2 = await core.inbox('Vòng A');
check(lb.messages?.[0]?.hops === undefined && lb2.messages?.[0]?.hops === 1,
  'a legacy message without hops counts as hop 0; its reply carries hop 1');
await run(['name', 'Vòng C']);
let budgetOk = true;
for (let i = 1; i <= 20; i++) {
  const r = await core.send({ from: 'Vòng C', to: `agy:${agyId}`, body: `thử ${i}`, wake: true });
  if (r.sent?.[0]?.wake_suppressed) budgetOk = false;
}
check(budgetOk, 'first 20 wake-enabled sends in a minute are not suppressed');
const m21 = await core.send({ from: 'Vòng C', to: `agy:${agyId}`, body: 'thử 21', wake: true });
check(m21.sent?.[0]?.wake_suppressed === true && m21.sent[0].delivery === 'inbox' && /loop guard/i.test(m21.sent[0].hint || ''),
  '21st wake-enabled send is delivered with wakes suppressed and a hint');
for (let i = 22; i <= 40; i++) await core.send({ from: 'Vòng C', to: `agy:${agyId}`, body: `thử ${i}`, wake: true });
check((await core.inbox(`agy:${agyId}`)).count === 40, '40 messages stay available in the inbox during suppression');
let eloop = null;
try { await core.send({ from: 'Vòng C', to: `agy:${agyId}`, body: 'thử 41', wake: true }); } catch (e) { eloop = e; }
check(eloop?.code === 'ELOOP' && /loop detected/i.test(eloop.message), '41st wake-enabled send in one minute throws ELOOP');
check((await core.inbox(`agy:${agyId}`)).count === 0, 'the 41st message is not written');
const loopLines = fs.existsSync(path.join(dataDir, 'loop.log'))
  ? fs.readFileSync(path.join(dataDir, 'loop.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
check(loopLines.some(l => l.event === 'stopped' && l.hops === 13)
  && loopLines.some(l => l.event === 'wake-suppressed' && l.to === `agy:${agyId}`)
  && loopLines.some(l => l.event === 'stopped' && l.count === 41), 'loop.log records hop stop, wake-suppressed and burst stop events');

// 11. Codex busy marks: JSON owner PID + heartbeat, stale by dead PID / 10-min TTL; legacy marks keep 30-min mtime rule.
const busyDir = path.join(dataDir, 'codex-busy');
const busyFile = path.join(busyDir, cid);
await hookRun('UserPromptSubmit');
const bm = fs.existsSync(busyFile) ? JSON.parse(fs.readFileSync(busyFile, 'utf8')) : null;
check(bm && Number.isFinite(bm.heartbeat) && Number.isInteger(bm.pid) && typeof bm.token === 'string' && Math.abs(bm.heartbeat - Date.now()) < 60000,
  'Codex UserPromptSubmit writes a JSON busy mark with owner pid, token and heartbeat');
let busyEntries = await core.codexBusyEntries();
check(busyEntries.find(e => e.file === cid)?.busy === true && busyEntries.find(e => e.file === cid)?.legacy === false,
  'codexBusyEntries reports the fresh hook mark as busy');
check(await hookRun('Stop') === null && !fs.existsSync(busyFile), 'Stop with no mail clears the busy mark');
const writeMark = (name, content, ageMs = 0) => {
  fs.mkdirSync(busyDir, { recursive: true });
  const file = path.join(busyDir, name);
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  if (ageMs) { const t = (Date.now() - ageMs) / 1000; fs.utimesSync(file, t, t); }
  return file;
};
const nowB = Date.now();
writeMark('t-deadpid', { pid: deadPid, token: 'a', at: nowB, heartbeat: nowB });
writeMark('t-oldhb', { pid: process.pid, token: 'b', at: nowB, heartbeat: nowB - 11 * 60e3 });
writeMark('t-livepid', { pid: process.pid, token: 'c', at: nowB, heartbeat: nowB });
writeMark('t-legacy-fresh', String(nowB));
writeMark('t-legacy-old', String(nowB - 31 * 60e3), 31 * 60e3);
writeMark('t-broken', '{not json');
const byName = Object.fromEntries((await core.codexBusyEntries()).map(e => [e.file, e]));
check(byName['t-deadpid']?.busy === false, 'busy mark with a dead owner PID is stale even with a fresh heartbeat');
check(byName['t-oldhb']?.busy === false, 'busy mark with a heartbeat over 10 minutes old is stale');
check(byName['t-livepid']?.busy === true, 'busy mark with a live owner PID and fresh heartbeat is busy');
check(byName['t-legacy-fresh']?.busy === true && byName['t-legacy-fresh']?.legacy === true, 'legacy timestamp mark is still busy within 30 minutes');
check(byName['t-legacy-old']?.busy === false && byName['t-legacy-old']?.legacy === true, 'legacy timestamp mark is stale after 30 minutes');
check(byName['t-broken']?.invalid === true && byName['t-broken']?.busy === false, 'malformed JSON busy mark is flagged invalid, not busy');
for (const n of ['t-deadpid', 't-oldhb', 't-livepid', 't-legacy-fresh', 't-legacy-old', 't-broken']) fs.rmSync(path.join(busyDir, n), { force: true });

await new Promise(r => setTimeout(r, 500));
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* temp cleanup only */ }
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
