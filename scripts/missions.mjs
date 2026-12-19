// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Shadow Missions: send a task to a brand-new OpenCode session and keep a
// visible, on-disk record of where it went, which model/agent was used, every
// status change and the final reply. Zero dependencies.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { DATA, opencodeExe, run, registerName, resolve, keyOf, label, makeRef, directory } from './shadow-core.mjs';
import { byId, capabilityLevelFor, makeContext } from './harnesses.mjs';
import { samePath } from './platform.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, 'shadow.mjs');
export const MISSIONS = path.join(DATA, 'missions');
const SENDER_TITLE = 'Shadow Missions';
const OPENCODE_RUN_TIMEOUT_MS = 10 * 60e3;
const WATCH_TIMEOUT_MS = 5 * 60e3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const err = (message, extra) => Object.assign(new Error(message), extra);
const now = () => new Date().toISOString();

async function readJson(file, fallback = null) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return fallback; }
}
async function writeAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
  await fsp.rename(tmp, file);
}
const listDir = async dir => { try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; } };
const safeId = id => String(id ?? '').replace(/[^A-Za-z0-9_.-]/g, '');
export const missionFile = id => path.join(MISSIONS, `${safeId(id)}.json`);
export const newMissionId = () => `m-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;

function recordEvent(rec, status, detail) {
  rec.updated = now();
  rec.events.push({ at: rec.updated, status, detail: String(detail ?? '') });
}

export function missionReceipt(rec) {
  if (!rec) return '';
  const session = rec.session?.id ? `session ${rec.session.id}` : 'new session';
  const model = rec.model?.requested
    ? `model: requested ${rec.model.requested}, applied ${rec.model.applied || 'none'}${rec.model.fallback_used ? ` (fallback: ${rec.model.fallback_reason || 'yes'})` : ''}`
    : 'model: harness default';
  const agent = rec.agent?.requested
    ? `agent: requested ${rec.agent.requested}, applied ${rec.agent.applied || 'none'}`
    : null;
  return [
    `mission ${rec.id} [${rec.status}]`,
    `target: ${rec.harness_label} (${rec.harness}) — ${session}${rec.title ? ` — «${rec.title}»` : ''}`,
    `directory: ${rec.session?.directory || '(unknown)'}`,
    model,
    agent,
    `delivery: ${rec.delivery?.path || 'pending'}`,
    rec.error ? `error: ${rec.error}` : null,
    `watch: shadow mission watch ${rec.id}`,
  ].filter(Boolean).join('\n');
}

export function missionSummary(rec) {
  return {
    id: rec.id, created: rec.created, updated: rec.updated, status: rec.status,
    harness: rec.harness, harness_label: rec.harness_label, title: rec.title,
    session: rec.session, model: rec.model, agent: rec.agent,
    delivery: rec.delivery, last_event: rec.events?.[rec.events.length - 1] || null,
    reply: rec.reply || null, error: rec.error || null,
    receipt: missionReceipt(rec),
  };
}

export function formatWatch(rec) {
  const last = rec.events?.[rec.events.length - 1];
  const where = `${rec.harness_label} (${rec.harness}) — ${rec.session?.id ? `session ${rec.session.id}` : 'new session'}${rec.title ? ` — «${rec.title}»` : ''}`;
  const lines = [
    `mission ${rec.id} [${rec.status}]`,
    `  where: ${where}`,
    `  directory: ${rec.session?.directory || '(unknown)'}`,
    `  model: ${rec.model?.requested ? `${rec.model.requested} → ${rec.model.applied || 'none'}${rec.model.fallback_used ? ` (fallback: ${rec.model.fallback_reason || 'yes'})` : ''}` : 'harness default'}`,
    `  agent: ${rec.agent?.requested ? `${rec.agent.requested} → ${rec.agent.applied || 'none'}` : 'harness default'}`,
    `  delivery: ${rec.delivery?.path || 'pending'}`,
    `  last event: ${last ? `${last.at} ${last.status} — ${last.detail}` : 'none'}`,
  ];
  if (rec.reply?.body) lines.push(`  reply: ${String(rec.reply.body).replace(/\s+/g, ' ').slice(0, 500)}`);
  if (rec.error) lines.push(`  error: ${rec.error}`);
  lines.push(`  watch: shadow mission watch ${rec.id}`);
  return lines.join('\n');
}

async function writeMission(rec, onEvent) {
  await writeAtomic(missionFile(rec.id), rec);
  if (onEvent) await onEvent(rec);
  return rec;
}

async function failMission(rec, detail, { code = 'MISSION_FAILED', onEvent = null } = {}) {
  rec.status = 'failed';
  rec.error = detail;
  recordEvent(rec, 'failed', detail);
  await writeMission(rec, onEvent);
  return err(detail, { code, mission_id: rec.id });
}

// ------------------------------------------------------------ model validation
function parseModelList(raw) {
  const text = String(raw ?? '').replace(/\x1b\[[0-9;]*m/g, '').trim();
  if (!text) return [];
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const data = JSON.parse(text);
      const list = Array.isArray(data) ? data : (Array.isArray(data.models) ? data.models : []);
      return list.map(x => typeof x === 'string' ? x : x?.id || x?.model || x?.name).filter(Boolean);
    } catch { /* plain text */ }
  }
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || /^(provider|model|available|models)\b/i.test(s)) continue;
    const m = s.match(/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:#-]+/);
    if (m) out.push(m[0]);
  }
  return [...new Set(out)];
}

// List models from `opencode models` when the CLI is available, or from an
// explicit SHADOW_OPENCODE_MODELS file/value for tests and offline machines.
export async function listHarnessModels({ c = makeContext(), cwd = process.cwd(), timeout = 15000 } = {}) {
  const override = process.env.SHADOW_OPENCODE_MODELS;
  if (override) {
    let raw = override;
    try {
      if (fs.existsSync(override)) raw = await fsp.readFile(override, 'utf8');
      else if (/[\\/]/.test(override) && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:#-]+$/.test(override) && !override.includes(',') && !override.includes('\n')) {
        return { available: false, models: [], source: 'SHADOW_OPENCODE_MODELS', reason: `model list file not found: ${override}` };
      }
    } catch { /* literal value */ }
    const models = parseModelList(raw);
    return { available: models.length > 0, models, source: 'SHADOW_OPENCODE_MODELS', reason: models.length ? null : 'model list is empty' };
  }
  const exe = opencodeExe();
  if (!exe) return { available: false, models: [], source: 'opencode', reason: 'OpenCode CLI not found on PATH' };
  const r = await run(exe, ['models'], timeout, { cwd });
  const models = r.code === 0 ? parseModelList(r.out) : [];
  return { available: models.length > 0, models, source: 'opencode models', reason: r.code === 0 ? (models.length ? null : 'model list is empty') : `opencode models exited ${r.code}: ${r.out.slice(0, 160)}` };
}

const modelKey = s => String(s ?? '').trim().toLowerCase();
const modelBase = s => modelKey(s).split('#')[0];
export function modelMatches(requested, available) {
  const req = modelKey(requested), got = modelKey(available);
  if (!req || !got) return false;
  return req === got || modelBase(req) === modelBase(got);
}

function editDistance(a, b) {
  const s = String(a), t = String(b);
  const prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    let last = prev[0]; prev[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (s[i - 1] === t[j - 1] ? 0 : 1));
      last = tmp;
    }
  }
  return prev[t.length];
}

export function closestModels(requested, models, limit = 5) {
  const req = modelKey(requested);
  return [...new Set(models)].map(m => {
    const k = modelKey(m);
    let score = editDistance(req, k);
    if (k.startsWith(req.split('/')[0] + '/')) score -= 1;
    if (k.includes(req.split('/').pop() || '')) score -= 1;
    return { m, score };
  }).sort((a, b) => a.score - b.score || a.m.localeCompare(b.m)).slice(0, limit).map(x => x.m);
}

// Returns { requested, applied, validation, fallback_used, fallback_reason, candidates }.
// With a model list: an invalid primary switches to the first valid fallback and
// records the switch; without any valid fallback it throws before delivery.
export async function preflightModel({ model, fallbacks = [], c = makeContext(), cwd = process.cwd() }) {
  const requested = typeof model === 'string' && model.trim() ? model.trim() : null;
  const list = fallbacks.map(x => String(x ?? '').trim()).filter(Boolean);
  if (!requested) return { requested: null, applied: null, validation: 'none', fallback_used: false, fallback_models: list };
  let catalog;
  try { catalog = await listHarnessModels({ c, cwd }); }
  catch (e) { catalog = { available: false, models: [], reason: e.message }; }
  if (!catalog.available) {
    return { requested, applied: requested, validation: 'unavailable', fallback_used: false,
      fallback_models: list, reason: catalog.reason || 'model list unavailable' };
  }
  if (catalog.models.some(m => modelMatches(requested, m))) {
    return { requested, applied: requested, validation: 'valid', fallback_used: false,
      fallback_models: list, models_available: catalog.models.length };
  }
  const candidates = closestModels(requested, catalog.models);
  const fallback = list.find(f => catalog.models.some(m => modelMatches(f, m)));
  if (fallback) {
    return { requested, applied: fallback, validation: 'invalid-primary', fallback_used: true,
      fallback_reason: 'validation', candidates, fallback_models: list, models_available: catalog.models.length };
  }
  throw err(`Unknown model "${requested}" for OpenCode.${candidates.length ? ` Closest matches: ${candidates.join(', ')}.` : ''} Run "opencode models" to list available models.`,
    { code: 'EUNKNOWNMODEL', candidates, requested });
}

// ------------------------------------------------------------------- missions
function targetIdentity(rec) {
  return { app: 'opencode', id: `mission-${rec.id}`, title: rec.title || rec.id };
}

async function missionText(rec) {
  const sender = await registerName(SENDER_TITLE);
  const ref = await makeRef(`mission:${rec.id}`, keyOf(sender), 0,
    { from: targetIdentity(rec), mission: rec.id, in_reply_to: rec.message_id });
  rec.ref = ref;
  return [
    `[Shadow] Mission ${rec.id} from «${SENDER_TITLE}» (custom name, another agent):`,
    rec.task,
    '',
    `This is a new OpenCode session created for mission ${rec.id}${rec.title ? ` («${rec.title}»)` : ''} in ${rec.session.directory}.`,
    'Do not reuse another chat for this work. When you finish, reply with the final report:',
    `↩ shadow_reply(ref="${ref}", body="…")`,
  ].join('\n');
}

function parseSessionId(out) {
  const text = String(out ?? '');
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith('{') && !s.startsWith('[')) continue;
    try {
      const data = JSON.parse(s);
      const found = findSessionIn(data);
      if (found) return found;
    } catch { /* not JSON */ }
  }
  const m = text.match(/(?:session(?:ID|_id|Id)?\s*["']?\s*[:=]\s*["']?)([A-Za-z0-9_-]{6,})/i)
    || text.match(/\b(ses_[A-Za-z0-9]{6,})\b/);
  return m ? m[1] : null;
}
function findSessionIn(data) {
  if (!data || typeof data !== 'object') return null;
  for (const k of ['sessionID', 'session_id', 'sessionId', 'session']) {
    if (typeof data[k] === 'string' && data[k].trim()) return data[k].trim();
  }
  if (typeof data.id === 'string' && /^(ses_|sess)/i.test(data.id)) return data.id;
  for (const v of Object.values(data)) {
    if (v && typeof v === 'object') { const hit = findSessionIn(v); if (hit) return hit; }
  }
  return null;
}

async function discoverSession(rec) {
  const created = Date.parse(rec.created) || 0;
  const chats = await directory({ fresh: true }).catch(() => []);
  const hit = chats.filter(e => e.app === 'opencode' && e.active >= created - 2000
    && (!rec.session.directory || !e.directory || samePath(e.directory, rec.session.directory)))
    .sort((a, b) => b.active - a.active)[0];
  return hit?.id || null;
}

export async function createMission({ task, to = 'opencode', model = null, agent = null, title = null,
  fallbackModels = [], directory: dir = null, c = makeContext(), watch = false, detach = true, onEvent = null } = {}) {
  const text = String(task ?? '').trim();
  if (!text) throw err('Missing mission task. Usage: shadow mission <task> [--to opencode] [--model provider/model] [--agent name] [--title text] [--watch]');
  const targetId = Array.isArray(to) ? to[0] : to;
  const def = byId(targetId || 'opencode');
  if (!def) throw err(`Unknown harness "${targetId}". Run shadow scan to list harness ids.`);
  const cap = capabilityLevelFor(def, c);
  const id = newMissionId();
  const created = now();
  const workdir = path.resolve(dir || process.cwd());
  const missionTitle = String(title ?? '').trim() || text.replace(/\s+/g, ' ').slice(0, 60);
  const fallbackList = [].concat(fallbackModels ?? []).map(x => String(x ?? '').trim()).filter(Boolean);
  const rec = {
    id, created, updated: created, status: 'created',
    task: text, title: missionTitle,
    harness: def.id, harness_label: def.label,
    message_id: `mission-${id}`,
    session: { id: null, new: true, source: 'pending', title: missionTitle, directory: workdir },
    target: { app: def.id, key: `mission:${id}`, title: missionTitle, directory: workdir },
    capability: cap,
    model: { requested: null, applied: null, validation: 'none', fallback_used: false, fallback_models: fallbackList },
    agent: { requested: null, applied: null, supported: false },
    delivery: { path: null, method: null, attempts: [] },
    events: [], reply: null, report: null, error: null, ref: null,
  };
  recordEvent(rec, 'created', `${def.label} mission for a new session in ${workdir}`);
  await writeMission(rec, onEvent);

  if (!cap.new_session) {
    throw await failMission(rec, `${def.label} is ${cap.level}; it cannot create a new session${cap.missing.length ? ` (cannot ${cap.missing.join(', ')})` : ''}. ${cap.reason}. Use shadow send to an existing chat, or install the harness CLI.`,
      { code: 'ENONEWSESSION', onEvent });
  }

  try {
    rec.model = { ...rec.model, ...await preflightModel({ model, fallbacks: fallbackList, c, cwd: workdir }) };
  } catch (e) {
    rec.model = { ...rec.model, requested: model, applied: null, validation: 'invalid-primary' };
    throw await failMission(rec, e.message, { code: e.code || 'EUNKNOWNMODEL', onEvent });
  }
  if (rec.model.fallback_used) recordEvent(rec, 'model-fallback', `primary ${rec.model.requested} rejected by validation; switched to ${rec.model.applied}`);

  const reqAgent = typeof agent === 'string' && agent.trim() ? agent.trim() : null;
  const agentSupported = def.capabilities.agent === 'cli' && cap.cli;
  rec.agent = { requested: reqAgent, applied: reqAgent && agentSupported ? reqAgent : null, supported: agentSupported };
  if (reqAgent && !agentSupported) recordEvent(rec, 'agent-ignored', `${def.label} cannot select an agent per message`);

  rec.status = 'queued';
  recordEvent(rec, 'queued', `preflight passed; model ${rec.model.applied || 'default'}${rec.agent.applied ? `, agent ${rec.agent.applied}` : ''}`);
  await writeMission(rec, onEvent);

  const sync = watch || process.env.SHADOW_MISSION_SYNC === '1';
  if (detach && !sync) {
    spawn(process.execPath, [CLI, 'mission-run', id], { cwd: workdir, detached: true, stdio: 'ignore', windowsHide: true, env: process.env }).unref();
    rec.receipt = missionReceipt(rec);
    return rec;
  }
  const out = await runMission(id, { c, onEvent });
  out.receipt = missionReceipt(out);
  return out;
}

export async function runMission(id, { c = makeContext(), onEvent = null } = {}) {
  const rec = await readJson(missionFile(id));
  if (!rec) throw err(`Unknown mission "${id}". Run shadow missions to list missions.`);
  if (['replied', 'failed', 'preflight-failed', 'blocked'].includes(rec.status)) return rec;
  if (rec.status === 'delivered') return refreshMission(id, { c, onEvent });
  const exe = opencodeExe();
  if (!exe) return failMission(rec, 'OpenCode CLI not found; a new session cannot be created. Set SHADOW_OPENCODE_EXE or install the opencode CLI.', { code: 'ENOCLI', onEvent });

  rec.status = 'sending';
  recordEvent(rec, 'sending', `starting a new OpenCode session in ${rec.session.directory}`);
  await writeMission(rec, onEvent);

  const text = await missionText(rec);
  await writeMission(rec, onEvent); // persist the reply ref before the CLI sees it
  const candidates = [];
  const primary = rec.model?.applied || null;
  if (primary) candidates.push(primary);
  for (const f of rec.model?.fallback_models || []) if (!candidates.some(m => modelMatches(m, f))) candidates.push(f);
  if (!candidates.length) candidates.push(null);
  const timeout = Number(process.env.SHADOW_MISSION_TIMEOUT_MS) || OPENCODE_RUN_TIMEOUT_MS;
  let last = null;
  for (let i = 0; i < candidates.length; i++) {
    const chosen = candidates[i];
    if (i > 0) {
      rec.model.applied = chosen;
      rec.model.fallback_used = true;
      rec.model.fallback_reason = 'wake-failed';
      recordEvent(rec, 'model-fallback', `primary ${primary || 'default'} failed at delivery (wake-failed); switched to ${chosen}`);
      await writeMission(rec, onEvent);
    }
    const args = ['run'];
    if (chosen) args.push('--model', chosen);
    if (rec.agent?.applied) args.push('--agent', rec.agent.applied);
    args.push(text);
    const r = await run(exe, args, timeout, { cwd: rec.session.directory, env: process.env });
    last = r;
    rec.delivery.attempts.push({ at: now(), model: chosen, code: r.code, out: r.out.slice(0, 300) });
    if (r.code === 0) break;
  }

  if (!last || last.code !== 0) {
    return failMission(rec, `OpenCode could not start the mission session (exit ${last?.code ?? '?'}): ${String(last?.out || '').slice(0, 500)}`,
      { code: 'EDELIVERY', onEvent });
  }

  const parsed = parseSessionId(last.out);
  const discovered = parsed ? null : await discoverSession(rec);
  rec.session.id = parsed || discovered || null;
  rec.session.source = parsed ? 'cli-output' : discovered ? 'store' : 'new';
  rec.delivery = { path: 'cli-wake', method: 'opencode run (new session)', session: rec.session.id, attempts: rec.delivery.attempts };
  rec.status = 'delivered';
  recordEvent(rec, 'delivered', rec.session.id
    ? `new session ${rec.session.id} started (${rec.session.source})`
    : 'new session started; its id will appear when OpenCode stores it');
  await writeMission(rec, onEvent);
  return refreshMission(id, { c, onEvent });
}

const SENDER_KEY = 'name:shadow-missions';
const SENDER_DIR = 'name_shadow-missions';
const senderMail = sub => path.join(DATA, 'mail', SENDER_DIR, sub);
async function listMail(dir) {
  return (await listDir(dir)).filter(e => e.isFile() && e.name.endsWith('.json')).map(e => e.name);
}

// A reply arrives in the Shadow Missions mailbox and carries the mission id.
// The reply is also the final report; keep both fields so show/watch agree.
export async function refreshMission(id, { c = makeContext(), onEvent = null } = {}) {
  const rec = await readJson(missionFile(id));
  if (!rec) return null;
  if (rec.reply) return rec;
  let best = null;
  for (const sub of ['inbox', 'read']) {
    for (const name of await listMail(senderMail(sub))) {
      const m = await readJson(path.join(senderMail(sub), name));
      if (!m || m.mission !== rec.id || m.from?.key === SENDER_KEY) continue;
      if (!best || String(m.at) > String(best.at)) best = m;
    }
  }
  if (best) {
    rec.reply = { at: best.at, from: best.from?.title || best.from?.key || 'target', body: best.body, message_id: best.id };
    rec.report = best.body;
    rec.status = 'replied';
    recordEvent(rec, 'replied', `report received from «${rec.reply.from}»`);
    await writeMission(rec, onEvent);
  }
  return rec;
}

export async function getMission(id, { c = makeContext(), refresh = true } = {}) {
  const rec = await readJson(missionFile(id));
  if (!rec) throw err(`Unknown mission "${id}". Run shadow missions to list missions.`);
  const out = refresh ? await refreshMission(id, { c }) : rec;
  if (out) out.receipt = missionReceipt(out);
  return out;
}

export async function listMissions() {
  const files = (await listDir(MISSIONS)).filter(e => e.isFile() && e.name.endsWith('.json'));
  const rows = [];
  for (const f of files) {
    const rec = await readJson(path.join(MISSIONS, f.name));
    if (rec?.id) rows.push(missionSummary(rec));
  }
  rows.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  return { count: rows.length, missions: rows };
}

export async function watchMission(id, { c = makeContext(), intervalMs = 500, timeoutMs = WATCH_TIMEOUT_MS, out = process.stdout } = {}) {
  let rec = await getMission(id, { c });
  let last = '';
  const emit = r => {
    const block = formatWatch(r);
    if (block !== last) { last = block; out.write(`${block}\n`); }
  };
  emit(rec);
  const end = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  const terminal = new Set(['replied', 'failed', 'preflight-failed', 'blocked']);
  while (!terminal.has(rec.status) && Date.now() < end) {
    await sleep(intervalMs);
    rec = await getMission(id, { c });
    emit(rec);
  }
  if (!terminal.has(rec.status)) out.write(`watch: timed out after ${Math.round((Number(timeoutMs) || 0) / 1000)}s; work is still recorded at ${missionFile(rec.id)}\n`);
  return rec;
}
