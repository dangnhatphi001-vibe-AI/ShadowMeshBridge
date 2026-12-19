// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Regression tests for Shadow Missions (v2.3): new-session routing, model
// preflight, fallback visibility, receipts, watch/show and capability levels.
// Uses a fake OpenCode CLI in an isolated data dir; never touches real chats.
//   node tests/missiontest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { byId, capabilityLevelFor, makeContext } from '../scripts/harnesses.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'scripts', 'shadow.mjs');
const MCP = path.join(here, '..', 'scripts', 'shadow-mcp.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-mission-test-'));
const home = path.join(tmp, 'home');
const bin = path.join(tmp, 'bin');
const work = path.join(tmp, 'work');
const dataDir = path.join(tmp, 'data');
for (const d of [home, bin, work, dataDir]) fs.mkdirSync(d, { recursive: true });
const log = path.join(tmp, 'opencode.log');
const env = {
  ...process.env,
  HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: path.join(home, 'AppData', 'Local'), XDG_CONFIG_HOME: path.join(home, '.config'),
  XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_STATE_HOME: path.join(home, '.local', 'state'),
  XDG_CACHE_HOME: path.join(home, '.cache'),
  PATH: bin, SHADOW_DATA_DIR: dataDir, SHADOW_OPENCODE_EXE: process.execPath,
  SHADOW_MISSION_TIMEOUT_MS: '5000',
};
for (const k of ['SHADOW_OPENCODE_MODELS', 'SHADOW_OPENCODE_DB', 'OPENCODE_DB', 'SHADOW_AGY_EXE', 'SHADOW_CODEX_EXE',
  'SHADOW_CLAUDE_DIRS', 'SHADOW_CODEX_INDEX', 'SHADOW_AGY_DIR']) delete env[k];

// Fake OpenCode CLI: `node models` and `node run …` are resolved from cwd.
fs.writeFileSync(path.join(work, 'models'), `console.log('anthropic/claude-sonnet-4-5'); console.log('openai/gpt-5#fast'); console.log('');`);
fs.writeFileSync(path.join(work, 'run'), `
const fs = require('fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
const mi = args.indexOf('--model');
const model = mi >= 0 ? args[mi + 1] : null;
if (process.env.SHADOW_TEST_FAIL_MODEL && model === process.env.SHADOW_TEST_FAIL_MODEL) { console.error('model unavailable'); process.exit(2); }
if (process.env.SHADOW_TEST_RUN_DELAY) { const end = Date.now() + Number(process.env.SHADOW_TEST_RUN_DELAY); while (Date.now() < end) {} }
console.log(JSON.stringify({ sessionID: 'sess-new-1' }));
`);
const fake = name => fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
for (const name of ['opencode', 'claude', 'codex', 'cursor', 'code']) fake(name);
fs.writeFileSync(path.join(home, '.aider.conf.yml'), 'model: test\n');

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };
const run = (args, extraEnv = {}) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...env, ...extraEnv }, encoding: 'utf8', cwd: work });
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* watch output is human-readable */ }
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, json };
};
const logLines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const missionFile = id => path.join(dataDir, 'missions', `${id}.json`);
const readMission = id => JSON.parse(fs.readFileSync(missionFile(id), 'utf8'));
const waitFor = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await new Promise(r => setTimeout(r, 100)); }
};
await run(['name', 'Mission Sender']);
await run(['name', 'Mission Receiver']);

// ------------------------------------------------------------------ creation + new session
const before = logLines().length;
const created = run(['mission', 'build the release notes', '--to', 'opencode', '--directory', work,
  '--model', 'anthropic/claude-sonnet-4-5', '--agent', 'reviewer', '--title', 'Release notes',
  '--watch', '--timeout', '5']);
const mid = (created.out.match(/mission (m-[A-Za-z0-9-]+)/) || [])[1];
check(created.status === 0 && Boolean(mid), `mission creates a visible record (${mid || 'no id'})`);
check(created.out.includes('[delivered]') && created.out.includes('session sess-new-1')
  && created.out.includes('Release notes') && created.out.includes('cli-wake'),
  'mission watch shows where work was sent, the new session and the delivery path');
const rec = mid ? readMission(mid) : null;
check(rec?.status === 'delivered' && rec.session?.new === true && rec.session?.id === 'sess-new-1'
  && rec.session?.directory === work && rec.harness === 'opencode' && rec.delivery?.path === 'cli-wake'
  && rec.model?.requested === 'anthropic/claude-sonnet-4-5' && rec.model?.applied === 'anthropic/claude-sonnet-4-5'
  && rec.agent?.applied === 'reviewer' && rec.events?.some(e => e.status === 'delivered'),
  'mission record has id, target, new session, model/agent, delivery path and status transitions');
const args = logLines()[before] || [];
check(args[0] === '--model' && !args.includes('--session')
  && args.includes('--model') && args[args.indexOf('--model') + 1] === 'anthropic/claude-sonnet-4-5'
  && args.includes('--agent') && args[args.indexOf('--agent') + 1] === 'reviewer'
  && args.some(a => a.includes('[Shadow] Mission') && a.includes('new OpenCode session') && a.includes('shadow_reply(ref=')),
  'delivery starts a brand-new OpenCode session (no --session) with model/agent and a reply ref');
const ref = ((args.find(a => a.includes('shadow_reply(ref=')) || '').match(/ref="([0-9a-f]{6})"/) || [])[1];
check(Boolean(ref), `mission text carries a reply ref (${ref || 'missing'})`);

// ------------------------------------------------------------------ invalid model preflight
const beforeBad = logLines().length;
const bad = run(['mission', 'do bad work', '--to', 'opencode', '--directory', work, '--model', 'nope/nope']);
check(bad.status === 1 && /Unknown model/.test(bad.out) && /nope\/nope/.test(bad.out) && /Closest matches:/.test(bad.out)
  && /anthropic\/claude-sonnet-4-5/.test(bad.out),
  'invalid model fails before delivery with closest matches');
check(logLines().length === beforeBad, 'invalid model starts no OpenCode session');
const badRec = (bad.json?.mission_id && fs.existsSync(missionFile(bad.json.mission_id))) ? readMission(bad.json.mission_id) : null;
check(badRec?.status === 'failed' && badRec.model?.applied === null
  && badRec.events?.some(e => e.status === 'failed') && !badRec.events?.some(e => e.status === 'sending'),
  'failed preflight is still recorded and never reaches delivery');

// ------------------------------------------------------------------ fallback visibility
const beforeVal = logLines().length;
const valFallback = run(['mission', 'fallback by validation', '--to', 'opencode', '--directory', work,
  '--model', 'nope/nope', '--fallback-model', 'anthropic/claude-sonnet-4-5', '--watch', '--timeout', '5']);
const vfid = (valFallback.out.match(/mission (m-[A-Za-z0-9-]+)/) || [])[1];
const vf = vfid ? readMission(vfid) : null;
check(valFallback.status === 0 && vf?.status === 'delivered' && vf.model?.applied === 'anthropic/claude-sonnet-4-5'
  && vf.model?.fallback_used === true && vf.model?.fallback_reason === 'validation'
  && vf.events?.some(e => e.status === 'model-fallback' && /validation/.test(e.detail)),
  'invalid primary switches to a fallback visibly before delivery');
check(logLines()[beforeVal]?.includes('--model') && logLines()[beforeVal][logLines()[beforeVal].indexOf('--model') + 1] === 'anthropic/claude-sonnet-4-5',
  'only the selected fallback model is passed to the new session');

const beforeWake = logLines().length;
const wakeFallback = run(['mission', 'fallback at wake', '--to', 'opencode', '--directory', work,
  '--model', 'openai/gpt-5#fast', '--fallback-model', 'anthropic/claude-sonnet-4-5', '--watch', '--timeout', '5'],
  { SHADOW_TEST_FAIL_MODEL: 'openai/gpt-5#fast' });
const wfid = (wakeFallback.out.match(/mission (m-[A-Za-z0-9-]+)/) || [])[1];
const wf = wfid ? readMission(wfid) : null;
check(wakeFallback.status === 0 && wf?.status === 'delivered' && wf.model?.applied === 'anthropic/claude-sonnet-4-5'
  && wf.model?.fallback_used === true && wf.model?.fallback_reason === 'wake-failed'
  && wf.events?.some(e => e.status === 'model-fallback' && /wake-failed/.test(e.detail))
  && wf.delivery?.attempts?.length === 2,
  'a failed primary wake retries the fallback and records the switch');

// ------------------------------------------------------------------ show, missions, watch + reply report
const show = run(['mission', 'show', mid]);
check(show.status === 0 && show.json?.id === mid && show.json?.session?.id === 'sess-new-1'
  && show.json?.receipt?.includes('watch: shadow mission watch'), 'mission show returns the full receipt');
const list = run(['missions']);
check(list.status === 0 && list.json?.missions?.some(m => m.id === mid && m.status === 'delivered'),
  'missions lists recorded missions');
const rep = run(['reply', '--ref', ref, '--body', 'report: release notes done']);
check(rep.status === 0 && rep.json?.sent?.[0]?.mission_id === mid && rep.json.sent[0].in_reply_to,
  'shadow_reply links the reply to the mission');
const show2 = run(['mission', 'show', mid]);
check(show2.json?.status === 'replied' && show2.json?.report === 'report: release notes done'
  && show2.json?.reply?.from?.includes('Mission') === false,
  'mission show picks up the final report from the reply');
const watch = run(['mission', 'watch', mid, '--timeout', '1']);
check(watch.status === 0 && watch.out.includes('[replied]') && watch.out.includes('report: release notes done')
  && watch.out.includes(`watch: shadow mission watch ${mid}`),
  'mission watch shows current state, last event and final report');

// ------------------------------------------------------------------ normal send receipt
const sent = run(['send', '--me', 'Mission Sender', '--to', 'Mission Receiver', '--body', 'hello',
  '--no-wake', '--model', 'x/y', '--agent', 'a1']);
const sr = sent.json?.sent?.[0];
check(sr?.message_id && sr.target?.app === 'name' && sr.target?.title === 'Mission Receiver'
  && sr.delivery_path === 'inbox' && /shadow history --me/.test(sr.watch || '')
  && sr.model?.requested === 'x/y' && sr.model?.applied === false && sr.agent?.requested === 'a1'
  && sr.receipt?.includes('message ') && sr.receipt?.includes('delivery: inbox'),
  'normal send returns a receipt with message id, target, model/agent and watch command');

// ------------------------------------------------------------------ capability levels
const capCtx = makeContext({ platform: process.platform, env, home, node: process.execPath, mcp: 'm', cli: CLI });
const ocCap = capabilityLevelFor(byId('opencode'), capCtx);
const claudeCap = capabilityLevelFor(byId('claude'), capCtx);
const aiderCap = capabilityLevelFor(byId('aider'), capCtx);
check(ocCap.level === 'full-control' && ocCap.wake && ocCap.new_session && ocCap.model_select,
  'OpenCode with a CLI reports full-control (wake, new session, model select)');
check(claudeCap.level === 'two-way-messaging' && claudeCap.missing.includes('new session') && claudeCap.missing.includes('model select'),
  'Claude reports two-way-messaging and names what it cannot do');
check(aiderCap.level === 'instructions-only' && aiderCap.missing.includes('wake'),
  'Aider reports instructions-only');
const scan = run(['scan']);
check(scan.status === 0 && /OpenCode \(opencode\)[\s\S]*level: full-control/.test(scan.out)
  && /Aider \(aider\)[\s\S]*level: instructions-only/.test(scan.out)
  && scan.out.includes('cannot new session, model select'),
  'scan shows capability level and missing controls');

// ------------------------------------------------------------------ no CLI blocks a new session
const noCli = run(['mission', 'no cli', '--to', 'opencode', '--directory', work], { SHADOW_OPENCODE_EXE: path.join(tmp, 'missing-opencode'), PATH: path.join(tmp, 'empty-bin') });
check(noCli.status === 1 && /cannot create a new session/.test(noCli.out) && /OpenCode CLI not found/.test(noCli.out),
  'mission fails clearly when the harness CLI cannot create a new session');

// ------------------------------------------------------------------ model list unavailable still records the choice
const unavailable = run(['mission', 'unverified model', '--to', 'opencode', '--directory', work,
  '--model', 'custom/model', '--watch', '--timeout', '5'], { SHADOW_OPENCODE_MODELS: path.join(tmp, 'no-such-model-list') });
const umid = (unavailable.out.match(/mission (m-[A-Za-z0-9-]+)/) || [])[1];
const um = umid ? readMission(umid) : null;
check(unavailable.status === 0 && um?.model?.validation === 'unavailable' && um?.model?.applied === 'custom/model'
  && um?.status === 'delivered', 'without a model list the requested model is used and marked unverified');

// ------------------------------------------------------------------ MCP new_session + schema
const mcp = spawn(process.execPath, [MCP], { env: { ...env, SHADOW_APP: 'codex' }, cwd: work });
const replies = []; let buf = '';
mcp.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { try { replies.push(JSON.parse(buf.slice(0, i))); } catch { /* ignore */ } buf = buf.slice(i + 1); } });
const rpc = m => mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
rpc({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
rpc({ id: 2, method: 'tools/list' });
rpc({ id: 3, method: 'tools/call', params: { name: 'shadow_send', arguments: { to: 'opencode', body: 'mcp mission', new_session: true, title: 'MCP mission', model: 'anthropic/claude-sonnet-4-5', fallback_model: ['openai/gpt-5#fast'] } } });
const got = await waitFor(() => replies.find(x => x.id === 3), 8000);
const mcpResult = JSON.parse(got?.result?.content?.[0]?.text || '{}');
check(mcpResult.new_session === true && mcpResult.mission_id && mcpResult.receipt?.includes('watch: shadow mission watch')
  && mcpResult.model?.requested === 'anthropic/claude-sonnet-4-5',
  'MCP shadow_send new_session returns the same visible mission receipt');
const sendSchema = replies.find(x => x.id === 2)?.result?.tools?.find(t => t.name === 'shadow_send')?.inputSchema?.properties || {};
check('new_session' in sendSchema && 'title' in sendSchema && 'fallback_model' in sendSchema,
  'MCP shadow_send schema exposes new_session, title and fallback_model');
mcp.stdin.end();
const mcpMission = mcpResult.mission_id ? await waitFor(() => {
  try { const m = readMission(mcpResult.mission_id); return m.status === 'delivered' ? m : null; } catch { return null; }
}, 8000) : null;
check(mcpMission?.status === 'delivered' && mcpMission?.session?.id === 'sess-new-1',
  'the MCP-created mission actually starts a new OpenCode session');

try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* temp cleanup only */ }
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
