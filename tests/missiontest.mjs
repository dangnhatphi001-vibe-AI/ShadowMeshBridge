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
// On macOS os.tmpdir() is under /var (a symlink to /private/var), while a
// child process cwd and realpath() return /private/var/...; compare physical
// folders, not just the alias string.
const realPath = p => { try { return fs.realpathSync(p); } catch { return p; } };
const sameDir = (a, b) => Boolean(a && b) && (a === b || realPath(a) === realPath(b));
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
  && sameDir(rec.session?.directory, work) && rec.harness === 'opencode' && rec.delivery?.path === 'cli-wake'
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

// ------------------------------------------------------------------ default cwd, --directory and open instructions
const cwdMission = run(['mission', 'work from caller cwd', '--to', 'opencode', '--title', 'Default cwd', '--watch', '--timeout', '5']);
const cwdId = (cwdMission.out.match(/mission (m-[A-Za-z0-9-]+)/) || [])[1];
const cwdRec = cwdId ? readMission(cwdId) : null;
check(cwdMission.status === 0 && cwdRec?.status === 'delivered' && sameDir(cwdRec.session?.directory, work)
  && cwdRec.session?.directory_source === 'cwd'
  && !sameDir(cwdRec.session.directory, path.resolve(here, '..')),
  'mission defaults to the caller cwd, not the ShadowMeshBridge install directory');
check(cwdMission.out.includes(`project folder «work» (${realPath(work)})`) && cwdMission.out.includes('chat title: «Default cwd»')
  && cwdMission.out.includes('open: OpenCode') && cwdMission.out.includes('find in GUI history:')
  && cwdMission.out.includes('History') && cwdMission.out.includes('(caller cwd)')
  && cwdMission.out.includes(`command: shadow mission open ${cwdId}`),
  'mission receipt and watch include plain open instructions (app, folder, title, GUI history, open command)');

const otherProject = path.join(tmp, 'other-project');
fs.mkdirSync(otherProject, { recursive: true });
// The fake OpenCode CLI runs `node models` / `node run` from the mission cwd.
for (const helper of ['run', 'models']) fs.copyFileSync(path.join(work, helper), path.join(otherProject, helper));
const dirMission = run(['mission', 'work in another project', '--to', 'opencode', '--directory', '../other-project',
  '--title', 'Other project', '--watch', '--timeout', '5']);
const dirId = (dirMission.out.match(/mission (m-[A-Za-z0-9-]+)/) || [])[1];
const dirRec = dirId ? readMission(dirId) : null;
check(dirMission.status === 0 && dirRec?.status === 'delivered' && sameDir(dirRec.session?.directory, otherProject)
  && dirRec.session?.directory_source === 'explicit' && sameDir(dirRec.target?.directory, otherProject)
  && dirMission.out.includes(`project folder «other-project» (${realPath(otherProject)})`) && dirMission.out.includes('(--directory)'),
  '--directory selects and visibly records the project folder');

const beforeMissingDir = logLines().length;
const missingDir = run(['mission', 'bad directory', '--to', 'opencode', '--directory', path.join(tmp, 'no-such-project')]);
check(missingDir.status === 1 && missingDir.json?.code === 'ENODIR' && /does not exist or is not a folder/.test(missingDir.out)
  && logLines().length === beforeMissingDir,
  'mission rejects a missing --directory before delivery');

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
check(show.json?.open?.app === 'OpenCode' && show.json?.open?.project?.name === 'work'
  && sameDir(show.json?.open?.project?.path, work) && show.json?.open?.chat_title === 'Release notes'
  && show.json?.open_instructions?.includes('find in GUI history:')
  && show.json.open_instructions.includes('«Release notes»') && show.json.open_instructions.includes(`shadow mission open ${mid}`),
  'mission show includes plain open instructions for the app, folder, title and GUI history');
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
check(watch.out.includes('open: OpenCode') && watch.out.includes(`project folder «work» (${work})`)
  && watch.out.includes(`chat title: «Release notes» (session sess-new-1)`)
  && watch.out.includes('find in GUI history:') && watch.out.includes(`command: shadow mission open ${mid}`),
  'mission watch includes plain open instructions');

// ------------------------------------------------------------------ mission open
const openLog = path.join(tmp, 'open.log');
const fakeOpen = path.join(tmp, 'fake-open.js');
fs.writeFileSync(fakeOpen, `const fs = require('fs');\nfs.appendFileSync(${JSON.stringify(openLog)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
const openEnv = { SHADOW_OPEN_EXE: process.execPath, SHADOW_OPEN_SCRIPT: fakeOpen };
const opened = run(['mission', 'open', mid], openEnv);
const openArgs = await waitFor(() => {
  try {
    const lines = fs.readFileSync(openLog, 'utf8').trim().split('\n').filter(Boolean);
    return lines.length ? JSON.parse(lines[lines.length - 1]) : null;
  } catch { return null; }
}, 8000);
check(opened.status === 0 && opened.json?.supported === true && opened.json?.opened === true
  && opened.json?.opened_project === true && opened.json?.opened_chat === false
  && opened.json?.exact_chat === false && opened.json?.method === 'project-directory'
  && openArgs?.length === 1 && sameDir(openArgs[0], work)
  && opened.json?.instructions?.includes('«Release notes»') && opened.json?.instructions?.includes('History')
  && /project folder only; the exact chat was not opened/.test(opened.json?.message || ''),
  'mission open opens the project folder for OpenCode and never claims it opened the exact chat');

const logLineCount = () => (fs.existsSync(openLog) ? fs.readFileSync(openLog, 'utf8').trim().split('\n').filter(Boolean).length : 0);
const beforeUnsupported = logLineCount();
const unsupported = run(['mission', 'claude mission task', '--to', 'claude', '--title', 'Claude task']);
const unsupportedId = unsupported.json?.mission_id;
const unsupportedRec = unsupportedId ? readMission(unsupportedId) : null;
const openUnsupported = unsupportedId ? run(['mission', 'open', unsupportedId], openEnv) : { status: null, json: null, out: '' };
check(unsupported.status === 1 && unsupportedRec?.harness === 'claude' && openUnsupported.status === 1
  && openUnsupported.json?.supported === false && openUnsupported.json?.opened === false
  && openUnsupported.json?.opened_project === false && openUnsupported.json?.opened_chat === false
  && openUnsupported.json?.method === 'none' && /not supported/.test(openUnsupported.json?.message || '')
  && /Claude Code/.test(openUnsupported.json?.instructions || '')
  && /Claude task/.test(openUnsupported.json?.instructions || '')
  && /History/.test(openUnsupported.json?.instructions || '')
  && logLineCount() === beforeUnsupported,
  'mission open reports unsupported harnesses honestly and opens nothing');

const openFailed = run(['mission', 'open', mid], { SHADOW_OPEN_EXE: path.join(tmp, 'missing-opener') });
check(openFailed.status === 1 && openFailed.json?.opened === false && openFailed.json?.opened_project === false
  && openFailed.json?.opened_chat === false && /Could not open project folder/.test(openFailed.json?.message || '')
  && openFailed.json?.instructions?.includes('«Release notes»'),
  'mission open reports a failed opener and still prints click instructions');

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
rpc({ id: 4, method: 'tools/call', params: { name: 'shadow_send', arguments: { to: 'opencode', body: 'mcp other project', new_session: true, title: 'MCP Other', directory: otherProject, model: 'anthropic/claude-sonnet-4-5' } } });
const got = await waitFor(() => replies.find(x => x.id === 3), 8000);
const mcpResult = JSON.parse(got?.result?.content?.[0]?.text || '{}');
check(mcpResult.new_session === true && mcpResult.mission_id && mcpResult.receipt?.includes('watch: shadow mission watch')
  && mcpResult.model?.requested === 'anthropic/claude-sonnet-4-5'
  && mcpResult.open?.app === 'OpenCode' && sameDir(mcpResult.open?.project?.path, work)
  && mcpResult.open?.chat_title === 'MCP mission' && /find in GUI history:/.test(mcpResult.open_instructions || '')
  && mcpResult.receipt?.includes(`project folder «work» (${realPath(work)})`)
  && mcpResult.receipt?.includes('chat title: «MCP mission»'),
  'MCP shadow_send new_session returns the same visible mission receipt with open instructions');
const sendSchema = replies.find(x => x.id === 2)?.result?.tools?.find(t => t.name === 'shadow_send')?.inputSchema?.properties || {};
check('new_session' in sendSchema && 'title' in sendSchema && 'fallback_model' in sendSchema && 'directory' in sendSchema,
  'MCP shadow_send schema exposes new_session, directory, title and fallback_model');
const got4 = await waitFor(() => replies.find(x => x.id === 4), 8000);
const mcpOther = JSON.parse(got4?.result?.content?.[0]?.text || '{}');
check(mcpOther.new_session === true && mcpOther.mission_id && sameDir(mcpOther.open?.project?.path, otherProject)
  && mcpOther.receipt?.includes(`project folder «other-project» (${otherProject})`),
  'MCP shadow_send directory chooses and records the project folder');
mcp.stdin.end();
const mcpMission = mcpResult.mission_id ? await waitFor(() => {
  try { const m = readMission(mcpResult.mission_id); return m.status === 'delivered' ? m : null; } catch { return null; }
}, 8000) : null;
check(mcpMission?.status === 'delivered' && mcpMission?.session?.id === 'sess-new-1',
  'the MCP-created mission actually starts a new OpenCode session');

try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* temp cleanup only */ }
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
