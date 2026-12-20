// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Shadow core. Each chat has a mailbox keyed by its own app id and is
// found by its title. Every message is one file (atomic write + fs.watch): no
// daemon, no shared state, no lock on the send path.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { agyExeCandidates, baseName, claudeSessionDirs, codexExeName, findOnPath, isWindows,
  opencodePaths, parseProcStatusPpid, parsePsPidComm, parsePsPpidComm, replaceFile, splitPathList } from './platform.mjs';
import { capabilitiesFor } from './harnesses.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, 'shadow.mjs');
export const DATA = process.env.SHADOW_DATA_DIR || path.join(here, '..', 'data');
const HOME = os.homedir();
const OC = opencodePaths({ env: process.env, home: HOME });
const SOURCES = {
  claude: process.env.SHADOW_CLAUDE_DIRS ? splitPathList(process.env.SHADOW_CLAUDE_DIRS) : claudeSessionDirs(),
  codex: process.env.SHADOW_CODEX_INDEX || path.join(HOME, '.codex', 'session_index.jsonl'),
  agy: process.env.SHADOW_AGY_DIR || path.join(HOME, '.gemini', 'antigravity', 'annotations'),
  opencode: OC.db,
};
export const APP_LABEL = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode', name: 'custom name' };
const APP_ALIAS = { claude: 'claude', codex: 'codex', agy: 'agy', antigravity: 'agy', opencode: 'opencode', oc: 'opencode', name: 'name' };
// Codex/Antigravity get the wake text as a command-line argument (Windows caps the whole line at 32767
// chars; POSIX ARG_MAX is larger but a conservative cap keeps every OS safe); Claude gets it through
// the hook's stderr, which has no such cap.
const CMDLINE_TEXT_LIMIT = 26000;
// Presence heartbeats older than this are stale even if the PID still exists.
const PRESENCE_MAX_AGE_MS = 2 * 60e3;
const PRESENCE_HEARTBEAT_MS = 15e3;
// Agent-to-agent loop guards: replies carry a hop count; wake bursts are budgeted.
const MAX_HOPS = 12;
const WAKE_SOFT_LIMIT = 20;
const WAKE_HARD_LIMIT = 40;
const WAKE_WINDOW_MS = 60e3;
// A Codex busy mark without a live owner PID expires after this heartbeat TTL.
const BUSY_TTL_MS = 10 * 60e3;
const LEGACY_BUSY_TTL_MS = 30 * 60e3;
// One `opencode run` turn can take minutes; the waker waits for it under the wake lock.
const OPENCODE_RUN_TIMEOUT_MS = 10 * 60e3;

export const norm = s => String(s ?? '').replace(/[đĐ]/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
export const keyOf = e => `${e.app}:${e.id}`;
export const label = e => `${e.title || e.id} (${APP_LABEL[e.app] || e.app})`;
// Mailbox path. Historical ASCII keys keep their old name; a key with other
// letters gets a hash suffix, so two non-Latin titles cannot share a folder.
const safe = key => {
  const s = String(key);
  if (/^[A-Za-z0-9_.:-]+$/.test(s)) return s.replace(/:/g, '_');
  return `${s.replace(/[^A-Za-z0-9_.-]/g, '_')}-${crypto.createHash('sha1').update(s).digest('hex').slice(0, 8)}`;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const err = (message, extra) => Object.assign(new Error(message), extra);
const box = (key, sub) => path.join(DATA, 'mail', safe(key), sub);
const pub = e => ({ key: keyOf(e), app: e.app, title: e.title || e.id, ...(e.directory ? { directory: e.directory } : {}) });
const brief = e => ({ key: keyOf(e), title: label(e), ...(e.directory ? { directory: e.directory } : {}) });

async function readJson(file, fallback = null) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return fallback; }
}
async function writeAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, typeof data === 'string' ? data : JSON.stringify(data));
  await replaceFile(tmp, file);
}
async function listDir(dir) {
  try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
}
async function listMsgs(dir) {
  return (await listDir(dir)).filter(e => e.isFile() && e.name.endsWith('.json')).map(e => e.name).sort();
}
const readPid = async file => Number(await fsp.readFile(file, 'utf8').catch(() => ''));
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
export function run(exe, args, timeout = 30000, opts = {}) {
  return new Promise(res => {
    let out = '';
    const c = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    const keep = d => { if (out.length < 8000) out += d; };
    c.stdout.on('data', keep); c.stderr.on('data', keep);
    const t = setTimeout(() => c.kill(), timeout);
    c.on('error', e => { clearTimeout(t); res({ code: -1, out: e.message }); });
    c.on('close', code => { clearTimeout(t); res({ code, out: out.trim() }); });
  });
}
const ps = command => run('powershell.exe', ['-NoProfile', '-Command', command]).then(r => r.out);

// Wait until `dir` holds a message, `stop()` says so, or `ms` passes (fs.watch + 1 s poll as a safety net).
function waitMail(dir, { ms = Infinity, stop = null } = {}) {
  return new Promise(res => {
    let done = false, watcher = null;
    const finish = n => { if (done) return; done = true; watcher?.close(); clearInterval(poll); clearTimeout(timer); res(n); };
    const check = async () => {
      if (stop && await stop()) return finish([]);
      const n = await listMsgs(dir); if (n.length) finish(n);
    };
    try { watcher = fs.watch(fs.realpathSync.native(dir), () => check()); } catch { /* poll only */ }
    const poll = setInterval(check, 1000);
    const timer = Number.isFinite(ms) ? setTimeout(() => finish([]), ms) : null;
    check();
  });
}
// Move messages to read/ and return them (a message someone else took first is skipped).
async function take(key, names) {
  const read = box(key, 'read');
  await fsp.mkdir(read, { recursive: true });
  const secret = await loadSecret();
  const out = [];
  for (const n of names) {
    const src = path.join(box(key, 'inbox'), n);
    const msg = await readJson(src);
    if (!msg) { await quarantine(key, n, src, 'unreadable'); continue; }
    const verdict = verifyMessage(msg, secret);
    if (verdict === 'invalid') { await quarantine(key, n, src, 'invalid-hmac'); continue; }
    const delivered = verdict === 'legacy' ? { ...msg, legacy: true } : msg;
    if (await fsp.rename(src, path.join(read, n)).then(() => true, () => false)) out.push(delivered);
  }
  return out;
}
async function untake(key, msgs) {
  for (const m of msgs) await fsp.rename(path.join(box(key, 'read'), `${m.id}.json`), path.join(box(key, 'inbox'), `${m.id}.json`)).catch(() => {});
}

// ------------------------------------------------------- message authentication
// Each local message carries sig="v1:<HMAC-SHA256>" over its fields, keyed by a
// random per-data-dir secret (data/secret.key, mode 0600). Legacy messages without
// sig stay readable; a message with a bad sig is quarantined and never delivered.
// Same-user processes that can read secret.key can still sign: this detects edits
// and corruption, not a hostile account.
let secretCache = null;
const secretFile = () => path.join(DATA, 'secret.key');
async function loadSecret() {
  if (secretCache) return secretCache;
  let s = null;
  try { s = (await fsp.readFile(secretFile(), 'utf8')).trim(); } catch { /* missing */ }
  if (!s || s.length < 32) return null;
  secretCache = s;
  return s;
}
async function getSecret() {
  const existing = await loadSecret();
  if (existing) return existing;
  const fresh = crypto.randomBytes(32).toString('hex');
  await fsp.mkdir(DATA, { recursive: true });
  // Write the full key to a private temp file, then hard-link it into place:
  // concurrent first sends all see either no file or the complete key, never an empty one.
  const final = secretFile();
  const tmp = `${final}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, `${fresh}\n`, { mode: 0o600 });
  const adopt = async () => {
    const shared = await loadSecret();
    if (!shared) throw err('data/secret.key exists but is empty or invalid; restore it from backup.');
    return shared;
  };
  try {
    try { await fsp.link(tmp, final); secretCache = fresh; return fresh; }
    catch (e) {
      if (e.code === 'EEXIST') return await adopt();
      if (!['EPERM', 'ENOTSUP', 'EXDEV', 'EINVAL', 'ENOSYS'].includes(e.code)) throw e;
      // Filesystem without hard links: exclusive create is still safe enough at startup.
      try { await fsp.writeFile(final, `${fresh}\n`, { flag: 'wx', mode: 0o600 }); secretCache = fresh; return fresh; }
      catch (e2) { if (e2.code !== 'EEXIST') throw e2; return await adopt(); }
    }
  } finally { await fsp.unlink(tmp).catch(() => {}); }
}
function msgDigest(m, secret) {
  // Model/agent selection is signed only when present, so older signatures stay valid.
  // Mission linkage is signed the same way: legacy messages keep their old digest.
  const selection = (m.model || m.agent) ? [m.model || '', m.agent || ''] : [];
  const mission = (m.mission || m.in_reply_to) ? [m.mission || '', m.in_reply_to || ''] : [];
  const payload = JSON.stringify([1, m.id, m.at, m.from?.key, m.from?.app, m.from?.title,
    m.to?.key, m.to?.app, m.to?.title, m.hops || 0, m.body, ...selection, ...mission]);
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}
function verifyMessage(m, secret) {
  if (!m || typeof m !== 'object' || typeof m.body !== 'string' || !m.from?.key || !m.to?.key) return 'invalid';
  if (m.sig === undefined) return 'legacy';
  if (!secret || typeof m.sig !== 'string' || !/^v1:[0-9a-f]{64}$/.test(m.sig)) return 'invalid';
  const expect = `v1:${msgDigest(m, secret)}`;
  const a = Buffer.from(m.sig), b = Buffer.from(expect);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? 'valid' : 'invalid';
}
export async function verifyMessageForTest(m) { return verifyMessage(m, await loadSecret()); }
async function quarantine(key, name, src, reason) {
  const dir = path.join(DATA, 'quarantine', safe(key));
  await fsp.mkdir(dir, { recursive: true });
  let dest = path.join(dir, name);
  if (fs.existsSync(dest)) dest = path.join(dir, `${name}.${Date.now().toString(36)}`);
  const moved = await fsp.rename(src, dest).then(() => true, () => false);
  if (moved) await fsp.appendFile(path.join(DATA, 'auth.log'), JSON.stringify({ at: new Date().toISOString(), key, name, reason }) + '\n').catch(() => {});
  return moved;
}
function logLoop(entry) {
  return fsp.appendFile(path.join(DATA, 'loop.log'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n').catch(() => {});
}
async function bumpWakeBudget(fromKey, toKey) {
  // Append-only so parallel senders do not lose each other's wake counts; every
  // sender only needs to see its own line plus recent history.
  const file = path.join(DATA, 'loop-budget', `${safe(fromKey)}--${safe(toKey)}.log`);
  const now = Date.now();
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.appendFile(file, `${now}\n`);
  let lines;
  try { lines = (await fsp.readFile(file, 'utf8')).split('\n').map(Number).filter(Number.isFinite); }
  catch { lines = [now]; }
  const list = lines.filter(t => now - t < WAKE_WINDOW_MS);
  if (lines.length > WAKE_HARD_LIMIT * 4) writeAtomic(file, list.map(t => `${t}\n`).join('')).catch(() => {});
  return Math.max(1, list.length);
}

// ---------------------------------------------------------------- directory
// Chat titles straight from each app's own store, cached per file mtime.
const fileCache = new Map();
const strOr = v => (typeof v === 'string' && v.trim() ? v.trim() : '');
const sessionModel = v => {
  const s = strOr(v);
  if (!s) return '';
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s);
      const p = strOr(o.providerID) || strOr(o.provider) || strOr(o.providerId);
      const m = strOr(o.modelID) || strOr(o.model) || strOr(o.id);
      if (p && m) return `${p}/${m}`;
      if (m) return m;
    } catch { /* plain string */ }
  }
  return s;
};
async function cachedParse(file, parse) {
  const st = await fsp.stat(file).catch(() => null);
  if (!st) return [];
  const hit = fileCache.get(file);
  if (hit?.mtime === st.mtimeMs && hit.size === st.size) return hit.entries;
  let entries = [];
  try { entries = parse(await fsp.readFile(file, 'utf8'), st); } catch { /* half-written file */ }
  fileCache.set(file, { mtime: st.mtimeMs, size: st.size, entries });
  return entries;
}
async function scanClaude() {
  const files = [];
  const walk = async (dir, depth) => {
    for (const e of await listDir(dir)) {
      if (e.isDirectory() && depth > 0) await walk(path.join(dir, e.name), depth - 1);
      else if (/^local_.+\.json$/.test(e.name)) files.push(path.join(dir, e.name));
    }
  };
  for (const base of SOURCES.claude) {
    await walk(path.join(base, 'claude-code-sessions'), 3);
    for (const e of await listDir(base)) if (e.isDirectory()) await walk(path.join(base, e.name, 'claude-code-sessions'), 3);
  }
  return (await Promise.all(files.map(f => cachedParse(f, raw => {
    const d = JSON.parse(raw);
    const prior = (d.priorCliSessionIds || []).map(x => typeof x === 'string' ? x : x?.id || x?.sessionId);
    const model = strOr(d.model) || strOr(d.model_name);
    const agent = strOr(d.agent) || strOr(d.agent_name);
    return d.sessionId ? [{ app: 'claude', id: d.sessionId, title: d.title || '', archived: Boolean(d.isArchived),
      active: Number(d.lastActivityAt) || 0, cli: [d.cliSessionId, d.lastAssistantCliSessionId, ...prior].filter(Boolean),
      ...(model ? { model } : {}), ...(agent ? { agent } : {}) }] : [];
  })))).flat();
}
const scanCodex = () => cachedParse(SOURCES.codex, raw => {
  const byId = new Map(); // later lines rename the thread
  for (const line of raw.split('\n')) {
    try {
      const r = JSON.parse(line);
      if (r.id) {
        const cur = byId.get(r.id);
        const model = strOr(r.model) || strOr(r.model_name) || cur?.model;
        const agent = strOr(r.agent) || strOr(r.agent_name) || cur?.agent;
        byId.set(r.id, { app: 'codex', id: r.id, title: r.thread_name || cur?.title || '', active: Date.parse(r.updated_at) || 0,
          ...(model ? { model } : {}), ...(agent ? { agent } : {}) });
      }
    } catch { /* blank or partial line */ }
  }
  return [...byId.values()];
});
async function scanAgy() {
  const ents = (await listDir(SOURCES.agy)).filter(e => e.name.endsWith('.pbtxt'));
  return (await Promise.all(ents.map(e => cachedParse(path.join(SOURCES.agy, e.name), (raw, st) => {
    const m = raw.match(/\btitle\s*:\s*("(?:\\.|[^"\\])*")/);
    let title = ''; try { title = m ? JSON.parse(m[1]) : ''; } catch { /* odd escape: keep the chat, untitled */ }
    return [{ app: 'agy', id: e.name.slice(0, -6), title, active: st.mtimeMs }];
  })))).flat();
}
// OpenCode keeps sessions in SQLite (session_v2 since v2, legacy session from v1).
// The real schema was verified read-only on OpenCode 2.6.4; missing tables/columns
// or an unreadable DB simply yield no OpenCode chats.
let sqliteModule = null;
const loadSqlite = () => sqliteModule ||= import('node:sqlite');
const msTime = v => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) return 0; return n < 1e12 ? n * 1000 : n; };
const ocCache = new Map();
async function scanOpenCode() {
  const file = SOURCES.opencode;
  if (!file) return [];
  let st;
  try { st = await fsp.stat(file); } catch { return []; }
  let wal = null; try { wal = await fsp.stat(`${file}-wal`); } catch { /* no WAL */ }
  const key = `${st.mtimeMs}:${st.size}:${wal?.mtimeMs || 0}:${wal?.size || 0}`;
  const hit = ocCache.get(file);
  if (hit?.key === key) return hit.entries;
  let entries = [];
  let db = null;
  try {
    const { DatabaseSync } = await loadSqlite();
    db = new DatabaseSync(file, { readOnly: true });
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    const byId = new Map();
    for (const table of ['session_v2', 'session']) {
      if (!tables.has(table)) continue;
      const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(r => r.name));
      if (!cols.has('id')) continue;
      const col = (name, alias = name, fallback = 'NULL') => (cols.has(name) ? `"${name}" AS "${alias}"` : `${fallback} AS "${alias}"`);
      const modelCol = ['model', 'model_id', 'modelID', 'model_name'].find(n => cols.has(n));
      const agentCol = ['agent', 'agent_name', 'agentName'].find(n => cols.has(n));
      const rows = db.prepare(`SELECT ${[
        col('id'), col('title', 'title', "''"), col('time_updated', 'time_updated', cols.has('time_created') ? '"time_created"' : '0'),
        col('time_archived'), col('parent_id'), col('directory', 'directory', "''"),
        modelCol ? `"${modelCol}" AS "model"` : 'NULL AS "model"',
        agentCol ? `"${agentCol}" AS "agent"` : 'NULL AS "agent"',
      ].join(', ')} FROM "${table}"`).all();
      for (const r of rows) {
        if (!r.id) continue;
        const model = sessionModel(r.model);
        const agent = strOr(r.agent);
        const e = { app: 'opencode', id: String(r.id), title: String(r.title || ''), active: msTime(r.time_updated),
          archived: Boolean(r.time_archived), directory: String(r.directory || ''), parent: r.parent_id ? String(r.parent_id) : null,
          ...(model ? { model } : {}), ...(agent ? { agent } : {}) };
        const cur = byId.get(e.id);
        if (!cur) byId.set(e.id, e);
        else {
          if (!cur.title && e.title) cur.title = e.title;
          cur.active = Math.max(cur.active, e.active);
          cur.archived = cur.archived || e.archived;
          if (!cur.directory && e.directory) cur.directory = e.directory;
          if (!cur.parent && e.parent) cur.parent = e.parent;
          if (!cur.model && model) cur.model = model;
          if (!cur.agent && agent) cur.agent = agent;
        }
      }
    }
    entries = [...byId.values()];
  } catch { entries = hit?.entries || []; }
  finally { try { db?.close(); } catch { /* already closed */ } }
  ocCache.set(file, { key, entries });
  return entries;
}
// Readability probe used by the doctor command.
export async function opencodeStoreInfo() {
  const file = SOURCES.opencode;
  if (!file) return { path: '', exists: false, ok: true, error: null, sessions: 0 };
  if (!fs.existsSync(file)) return { path: file, exists: false, ok: true, error: null, sessions: 0 };
  try {
    const { DatabaseSync } = await loadSqlite();
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
      if (!tables.has('session_v2') && !tables.has('session')) return { path: file, exists: true, ok: false, error: 'no session table', sessions: 0 };
      return { path: file, exists: true, ok: true, error: null, sessions: (await scanOpenCode()).length };
    } finally { db.close(); }
  } catch (e) { return { path: file, exists: true, ok: false, error: e.message, sessions: 0 }; }
}
async function scanNames() {
  return Object.entries(await readJson(path.join(DATA, 'names.json'), {}))
    .map(([id, v]) => ({ app: 'name', id, title: v.title, active: v.seen || 0 }));
}
let dirCache = { at: 0, list: [] };
export async function directory({ fresh = false } = {}) {
  if (fresh || Date.now() - dirCache.at > 2000) {
    dirCache = { at: Date.now(), list: (await Promise.all([scanClaude(), scanCodex(), scanAgy(), scanOpenCode(), scanNames()])).flat() };
  }
  return dirCache.list;
}
const byRecent = (a, b) => (Boolean(a.archived) - Boolean(b.archived)) || (b.active - a.active);

// Title (accent/case-insensitive, whole or partial), key "app:id", or raw id -> chat.
// Same title twice: the most recently active chat wins, the rest come back in `others`.
export async function resolve(query, { fresh = false } = {}) {
  if (query?.app && query?.id) return query;
  let q = String(query ?? '').trim();
  if (!q) throw err('Missing chat name.');
  let app = null;
  const m = q.match(/^([a-z]+)\s*:\s*(.+)$/i);
  if (m && APP_ALIAS[m[1].toLowerCase()]) { app = APP_ALIAS[m[1].toLowerCase()]; q = m[2].trim(); }
  const pool = (await directory({ fresh })).filter(e => !app || e.app === app);
  const byId = pool.find(e => e.id === q || e.cli?.includes(q));
  if (byId) return byId;
  const nq = norm(q), words = nq.split(' ');
  if (!nq) throw err(`Invalid name "${query}".`);
  const exact = pool.filter(e => norm(e.title) === nq).sort(byRecent);
  if (exact.length) return { ...exact[0], others: exact.slice(1, 6).map(brief) };
  const partial = pool.filter(e => {
    const haystack = norm(`${e.title || ''} ${e.directory || ''}`);
    return haystack.includes(nq) || words.every(w => haystack.includes(w));
  }).sort(byRecent);
  if (partial.length === 1) return partial[0];
  if (!fresh) return resolve(query, { fresh: true }); // maybe a chat created a moment ago
  if (partial.length) throw err(`"${query}" matches several chats; be more specific or use a key.`, { candidates: partial.slice(0, 8).map(brief) });
  const near = pool.map(e => ({ e, s: words.filter(w => norm(`${e.title || ''} ${e.directory || ''}`).includes(w)).length })).filter(x => x.s)
    .sort((a, b) => b.s - a.s || byRecent(a.e, b.e)).slice(0, 8).map(x => brief(x.e));
  throw err(`No chat named "${query}".`, { candidates: near });
}

// Mailbox for an app with no chat titles of its own (a custom UI).
export async function registerName(name) {
  const title = String(name ?? '').trim();
  const id = norm(title).replace(/ /g, '-');
  if (!id) throw err('Invalid name.');
  const file = path.join(DATA, 'names.json');
  await writeAtomic(file, { ...await readJson(file, {}), [id]: { title, seen: Date.now() } });
  dirCache.at = 0;
  return { app: 'name', id, title };
}

// ------------------------------------------------------------------ mailbox
let seq = 0;
const newId = () => `${String(Date.now()).padStart(14, '0')}-${process.pid}-${(seq++).toString(36)}`;

function selectionReason(app, caps, kind, deliveryMode, wake, wakeAllowed, wakeSuppressed) {
  const cap = caps[kind];
  const targetName = APP_LABEL[app] || app || 'target';
  if (cap === 'cli') {
    if (!wake || !wakeAllowed) return wakeSuppressed
      ? `Wake suppressed by the message-loop guard; the message waits in the inbox and the requested ${kind} was not applied.`
      : `Sent without wake; the message waits in the inbox and the requested ${kind} was not applied.`;
    if (deliveryMode === 'inbox') return `The harness CLI is unavailable; the message waits in the inbox and the requested ${kind} was not applied.`;
    if (deliveryMode === 'live') return `The chat was live in shadow_inbox; the message was delivered there and the requested ${kind} was not applied.`;
    return `The requested ${kind} could not be applied by the CLI wake path.`;
  }
  if (cap === 'config') return `${targetName} reads ${kind} selection from config; Shadow cannot override it per message.`;
  if (cap === 'session') return `${targetName} keeps its own session ${kind}; Shadow cannot switch it per message.`;
  return `${targetName} has no ${kind} selection support.`;
}

// Human-readable delivery path for receipts. `delivery` keeps its historical
// live/wake/inbox values so existing clients and tests keep working.
async function deliveryPath(target, mode) {
  if (mode === 'live') return 'mcp';
  if (mode === 'inbox') return 'inbox';
  if (target.app === 'agy') return 'sidecar';
  if (target.app === 'claude') return 'hook';
  if (target.app === 'codex') return (await codexBusy(target.id)) ? 'hook' : 'cli-wake';
  if (target.app === 'opencode') return 'cli-wake';
  return 'inbox';
}

export async function send({ from, to, body, wake = true, hops = 0, model, agent, mission, in_reply_to }) {
  if (!body) throw err('Missing message body.');
  hops = Number.isInteger(hops) && hops > 0 ? hops : 0;
  const reqModel = typeof model === 'string' && model.trim() ? model.trim() : null;
  const reqAgent = typeof agent === 'string' && agent.trim() ? agent.trim() : null;
  const reqMission = typeof mission === 'string' && mission.trim() ? mission.trim() : null;
  const reqReply = typeof in_reply_to === 'string' && in_reply_to.trim() ? in_reply_to.trim() : null;
  if (hops > MAX_HOPS) {
    await logLoop({ event: 'stopped', from: String(from ?? ''), hops });
    throw err(`Message loop stopped after ${MAX_HOPS} hops between chats. Ask the user how to continue.`, { code: 'ELOOP', hops });
  }
  // Mission replies use a synthetic identity (the new session has no chat title
  // yet), so accept a complete {app,id,title} entry as well as a lookup name.
  const sender = from && typeof from === 'object' && from.app && from.id ? from : await resolve(from);
  const secret = await getSecret();
  const results = [];
  for (const target of await Promise.all([].concat(to).map(t => resolve(t)))) {
    const key = keyOf(target), fromKey = keyOf(sender);
    let wakeAllowed = wake, wake_suppressed = false;
    if (wake) {
      try {
        const count = await bumpWakeBudget(fromKey, key);
        if (count > WAKE_HARD_LIMIT) {
          await logLoop({ event: 'stopped', from: fromKey, to: key, count, window_s: WAKE_WINDOW_MS / 1000 });
          throw err(`Message loop detected: ${count} wake-enabled messages from «${label(sender)}» to «${label(target)}» in one minute. Stop and ask the user.`, { code: 'ELOOP' });
        }
        if (count > WAKE_SOFT_LIMIT) {
          wakeAllowed = false; wake_suppressed = true;
          await logLoop({ event: 'wake-suppressed', from: fromKey, to: key, count });
        }
      } catch (e) { if (e.code === 'ELOOP') throw e; /* budget file unavailable: still deliver */ }
    }
    const msg = { id: newId(), at: new Date().toISOString(), from: pub(sender), to: pub(target), body: String(body) };
    if (hops) msg.hops = hops;
    if (reqModel) msg.model = reqModel;
    if (reqAgent) msg.agent = reqAgent;
    if (reqMission) msg.mission = reqMission;
    if (reqReply) msg.in_reply_to = reqReply;
    msg.sig = `v1:${msgDigest(msg, secret)}`;
    await writeAtomic(path.join(box(key, 'inbox'), `${msg.id}.json`), msg);
    writeAtomic(path.join(box(fromKey, 'sent'), `${msg.id}.json`), msg).catch(() => {});
    const deliveryMode = await delivery(target, wakeAllowed);
    const caps = capabilitiesFor(target.app);
    const r = { to: label(target), key, id: msg.id, delivery: deliveryMode };
    r.message_id = msg.id;
    r.target = { app: target.app, key, title: target.title || target.id,
      ...(target.directory ? { directory: target.directory } : {}) };
    r.delivery_path = await deliveryPath(target, deliveryMode);
    r.watch = `shadow history --me ${JSON.stringify(label(sender))} --with ${JSON.stringify(label(target))}`;
    if (reqMission) r.mission_id = reqMission;
    if (reqReply) r.in_reply_to = reqReply;
    const canApplyCli = (kind, cap) => cap === 'cli' && deliveryMode === 'wake' && wakeAllowed && wake;
    if (reqModel) {
      r.model_requested = reqModel;
      if (canApplyCli('model', caps.model)) r.model_applied = true;
      else {
        r.model_applied = false;
        r.model_reason = selectionReason(target.app, caps, 'model', deliveryMode, wake, wakeAllowed, wake_suppressed);
      }
      r.model = { requested: reqModel, applied: Boolean(r.model_applied),
        ...(r.model_reason ? { reason: r.model_reason } : {}) };
    }
    if (reqAgent) {
      r.agent_requested = reqAgent;
      if (canApplyCli('agent', caps.agent)) r.agent_applied = true;
      else {
        r.agent_applied = false;
        r.agent_reason = selectionReason(target.app, caps, 'agent', deliveryMode, wake, wakeAllowed, wake_suppressed);
      }
      r.agent = { requested: reqAgent, applied: Boolean(r.agent_applied),
        ...(r.agent_reason ? { reason: r.agent_reason } : {}) };
    }
    if (wake_suppressed) r.wake_suppressed = true;
    if (r.delivery === 'inbox' && wake) {
      r.hint = wake_suppressed
        ? 'Wake suppressed by the message-loop guard: the message waits in the inbox until the chat reads it.'
        : 'The chat cannot be woken right now (app closed?): the message waits and is delivered when the chat opens.';
    }
    if (target.others?.length) r.same_title = target.others;
    r.receipt = [
      `message ${msg.id}`,
      `target: ${r.target.title} (${target.app})${target.directory ? ` in ${target.directory}` : ''}`,
      reqModel ? `model: requested ${reqModel}, applied ${Boolean(r.model_applied)}${r.model_reason ? ` (${r.model_reason})` : ''}` : null,
      reqAgent ? `agent: requested ${reqAgent}, applied ${Boolean(r.agent_applied)}${r.agent_reason ? ` (${r.agent_reason})` : ''}` : null,
      `delivery: ${r.delivery_path}`,
      `watch: ${r.watch}`,
    ].filter(Boolean).join('\n');
    results.push(r);
  }
  return { from: label(sender), sent: results };
}
// The OpenCode CLI (verified shape: `opencode run --session <id> <text>`).
// An explicit SHADOW_OPENCODE_EXE never falls back to PATH, so tests stay isolated.
export const opencodeExe = () => {
  if (process.env.SHADOW_OPENCODE_EXE) return fs.existsSync(process.env.SHADOW_OPENCODE_EXE) ? process.env.SHADOW_OPENCODE_EXE : null;
  const name = isWindows() ? 'opencode.exe' : 'opencode';
  const candidates = [path.join(HOME, '.opencode', 'bin', name), findOnPath('opencode'), path.join(HOME, '.local', 'bin', name)];
  return candidates.find(p => p && fs.existsSync(p)) || null;
};
async function delivery(target, wake) {
  const key = keyOf(target);
  if (await isLive(key)) return 'live'; // the chat is inside shadow_inbox(wait) right now
  if (!wake) return 'inbox';
  if (target.app === 'codex') { spawnWaker(key); return 'wake'; }
  if (target.app === 'agy') return alive(await readPid(AGY_LOCK())) ? 'wake' : 'inbox'; // the sidecar picks it up
  if (target.app === 'claude') return alive(await readPid(watchLock(key))) ? 'wake' : 'inbox'; // the hook picks it up
  if (target.app === 'opencode') { // the CLI starts an idle session turn with the mail
    if (!opencodeExe()) return 'inbox';
    spawnWaker(key);
    return 'wake';
  }
  return 'inbox';
}

export async function inbox(me, { wait = 0, peek = false, limit = 100 } = {}) {
  const self = await resolve(me);
  const key = keyOf(self), dir = box(key, 'inbox');
  await fsp.mkdir(dir, { recursive: true });
  let names = await listMsgs(dir);
  if (!names.length && wait > 0) {
    const pfile = path.join(DATA, 'presence', `${safe(key)}.json`);
    const ms = Math.min(wait, 3600) * 1000;
    const token = crypto.randomBytes(4).toString('hex');
    const now = Date.now();
    const p = { pid: process.pid, token, state: 'waiting', task: null, app: self.app, key, title: self.title || self.id,
      since: now, heartbeat: now, until: now + ms };
    await writeAtomic(pfile, p);
    const beat = setInterval(() => {
      readJson(pfile).then(cur => { if (cur?.token === token) return writeAtomic(pfile, { ...p, heartbeat: Date.now() }); }).catch(() => {});
    }, PRESENCE_HEARTBEAT_MS);
    beat.unref?.();
    try { names = await waitMail(dir, { ms }); } finally {
      clearInterval(beat);
      if ((await readJson(pfile))?.token === token) await fsp.unlink(pfile).catch(() => {});
    }
  }
  const batch = names.slice(0, limit);
  let messages;
  if (peek) {
    messages = [];
    const secret = await loadSecret();
    for (const n of batch) {
      const src = path.join(dir, n);
      const msg = await readJson(src);
      if (!msg) continue;
      const verdict = verifyMessage(msg, secret);
      if (verdict === 'invalid') { await quarantine(key, n, src, 'invalid-hmac'); continue; }
      messages.push(verdict === 'legacy' ? { ...msg, legacy: true } : msg);
    }
  } else messages = await take(key, batch);
  // Another reader (or quarantine) may have changed the folder; count what is really left.
  const more = (await listMsgs(dir)).length;
  return { me: label(self), key, count: messages.length, more, messages };
}
// Old presence files have {pid, until, token} only. New ones add heartbeat and
// state: a PID-owned beacon must stay fresh; a pid 0 status (one-shot CLI) lives
// for its TTL.
export function presenceAlive(p, now = Date.now()) {
  if (!p || typeof p !== 'object') return false;
  if (!(Number(p.until) > now)) return false;
  if (p.heartbeat !== undefined) {
    const pid = Number(p.pid) || 0;
    if (pid === 0) return true; // one-shot status (CLI/MCP tool): lives for its TTL
    const hb = Number(p.heartbeat);
    if (!Number.isFinite(hb) || now - hb > PRESENCE_MAX_AGE_MS) return false;
    return alive(pid);
  }
  return alive(Number(p.pid));
}
async function isLive(key) {
  return presenceAlive(await readJson(path.join(DATA, 'presence', `${safe(key)}.json`)));
}
const PRESENCE_STATES = new Set(['idle', 'working', 'busy', 'waiting']);
async function writeStatusPresence(self, { state, task, ttl, pid } = {}) {
  const key = keyOf(self), file = path.join(DATA, 'presence', `${safe(key)}.json`);
  const existing = await readJson(file);
  const now = Date.now();
  const prevState = String(existing?.state || '').toLowerCase();
  const st = state === undefined
    ? (PRESENCE_STATES.has(prevState) ? prevState : (task !== undefined ? 'working' : 'idle'))
    : String(state).toLowerCase();
  if (!PRESENCE_STATES.has(st)) throw err(`Unknown status state "${state}" (use idle, working, busy or waiting).`);
  const ttlS = Math.min(3600, Math.max(1, Number(ttl) || 900));
  const t = (task !== undefined ? String(task ?? '') : (prevState === st ? String(existing?.task ?? '') : '')).trim().slice(0, 300) || null;
  const owner = pid === undefined ? 0 : Number(pid) || 0;
  const sameOwner = Number(existing?.pid) === owner;
  const p = { pid: owner, token: crypto.randomBytes(4).toString('hex'), state: st, task: t, app: self.app, key,
    title: self.title || self.id, since: prevState === st && sameOwner && Number(existing?.since) ? Number(existing.since) : now,
    heartbeat: now, until: now + ttlS * 1000 };
  await writeAtomic(file, p);
  return p;
}
export async function presenceEntries() {
  const dir = path.join(DATA, 'presence');
  const files = (await listDir(dir)).filter(e => e.isFile() && e.name.endsWith('.json'));
  if (!files.length) return [];
  const chats = await directory().catch(() => []);
  const byFile = new Map(chats.map(c => [`${safe(keyOf(c))}.json`, c]));
  const out = [];
  for (const f of files) {
    const p = await readJson(path.join(dir, f.name));
    const chat = p?.key ? chats.find(c => keyOf(c) === p.key) : byFile.get(f.name);
    const ok = Boolean(p && typeof p === 'object');
    const hb = Number(p?.heartbeat);
    out.push({
      file: f.name, key: String(p?.key || (chat ? keyOf(chat) : `file:${f.name.slice(0, -5)}`)),
      app: String(p?.app || chat?.app || 'unknown'), title: String(p?.title || chat?.title || p?.key || f.name),
      state: ok ? String(p.state || (p.until > Date.now() ? 'waiting' : 'expired')) : 'invalid',
      task: ok && p.task != null ? String(p.task) : null,
      pid: ok ? Number(p.pid) || 0 : 0, live: ok && presenceAlive(p),
      heartbeat: Number.isFinite(hb) && hb > 0 ? hb : null, since: ok ? Number(p.since) || null : null,
      until: ok ? Number(p.until) || null : null, invalid: !ok,
    });
  }
  return out;
}
// Report/clear one chat's status, and list every live (or stale) presence entry.
// A status written by a one-shot CLI/MCP call is TTL-based (pid 0) because that
// process exits immediately; a waiting shadow_inbox holds a real PID + heartbeat.
export async function status(me, { state, task, clear = false, ttl = 0, includeStale = false, pid = 0 } = {}) {
  let self = null;
  const setting = clear || state !== undefined || task !== undefined;
  if (setting) {
    if (!me) throw err('Missing chat name.');
    self = await resolve(me);
    if (clear) await fsp.unlink(path.join(DATA, 'presence', `${safe(keyOf(self))}.json`)).catch(() => {});
    else await writeStatusPresence(self, { state, task, ttl, pid });
  }
  const entries = await presenceEntries();
  const now = Date.now();
  const chats = entries.filter(e => includeStale || e.live).map(e => ({
    key: e.key, title: e.title, app: e.app, state: e.state, task: e.task, live: e.live, pid: e.pid,
    heartbeat_age_s: e.heartbeat ? Math.max(0, Math.round((now - e.heartbeat) / 1000)) : null,
    ...(e.live ? {} : { stale: true }),
  }));
  chats.sort((a, b) => (b.live - a.live) || ((a.heartbeat_age_s ?? 1e9) - (b.heartbeat_age_s ?? 1e9)));
  return { ...(self ? { me: label(self) } : {}), count: chats.length, chats };
}
// Live { state, task } by chat key, for shadow_find listings.
export async function liveStatuses() {
  const out = {};
  for (const e of await presenceEntries()) if (e.live) out[e.key] = { state: e.state, task: e.task };
  return out;
}

export async function history(me, { peer = null, limit = 20 } = {}) {
  const self = await resolve(me);
  const key = keyOf(self);
  const other = peer ? keyOf(await resolve(peer)) : null;
  const files = [];
  for (const sub of ['inbox', 'read', 'sent']) for (const n of (await listMsgs(box(key, sub))).slice(-limit * 4)) files.push({ n, sub });
  files.sort((a, b) => (a.n === b.n ? (a.sub === 'sent') - (b.sub === 'sent') : (a.n < b.n ? 1 : -1))); // newest first; a self-sent copy prefers inbox/read
  const out = [], seen = new Set(), secret = await loadSecret();
  for (const f of files) {
    if (out.length >= limit) break;
    const file = path.join(box(key, f.sub), f.n);
    const m = await readJson(file);
    if (!m || seen.has(m.id)) continue;
    const verdict = verifyMessage(m, secret);
    if (verdict === 'invalid') { // quarantine tampered inbox files; skip tampered copies elsewhere
      if (f.sub === 'inbox') await quarantine(key, f.n, file, 'invalid-hmac');
      continue;
    }
    if (other && m.from.key !== other && m.to.key !== other) continue;
    seen.add(m.id);
    out.push({ dir: f.sub === 'sent' ? 'sent' : 'received', at: m.at, from: m.from.title, to: m.to.title, body: m.body, unread: f.sub === 'inbox' });
  }
  return { me: label(self), key, messages: out.reverse() };
}

// ------------------------------------------------------------ text + reply
// What the receiving chat sees: who sent it, the message, one reply line.
// shadow_reply(ref) knows both ends, so no ids or `me` to copy.
export async function mailText(key, msgs, { tag = '[Shadow] ', limit = CMDLINE_TEXT_LIMIT } = {}) {
  const refs = new Map();
  for (const m of msgs) {
    const e = refs.get(m.from.key) || { title: m.from.title, hops: 0, ref: null };
    e.hops = Math.max(e.hops, Number(m.hops) || 0);
    refs.set(m.from.key, e);
  }
  for (const [fromKey, e] of refs) e.ref = await makeRef(key, fromKey, e.hops);
  const footer = [...refs.values()].map(r => `↩ ${refs.size > 1 ? `«${r.title}»: ` : ''}shadow_reply(ref="${r.ref}", body="…")`).join('\n');
  const header = m => `${tag}Message from «${m.from.title}» (${APP_LABEL[m.from.app] || m.from.app}, another agent):\n`;
  // The whole text must fit `limit` (the Windows command line cap): headers,
  // footer, note and every body share one budget; long bodies spill to blobs.
  const items = msgs.map(m => ({ m, header: header(m) }));
  const finite = Number.isFinite(limit);
  let budget = finite ? limit - footer.length - 2 : Infinity; // footer + its blank line
  const MIN_BODY = 120, minBody = x => Math.min(x.m.body.length, MIN_BODY);
  let headers = items.reduce((s, x) => s + x.header.length, 0);
  let mins = items.reduce((s, x) => s + minBody(x), 0);
  let dropped = 0;
  const noteFor = n => `[${n} more message(s) not shown; read them with shadow_history]`;
  const needed = () => 2 * (items.length + (dropped ? 1 : 0)) + headers + (dropped ? noteFor(dropped).length : 0) + mins;
  while (items.length && finite && budget < needed()) { const x = items.pop(); headers -= x.header.length; mins -= minBody(x); dropped++; }
  const note = dropped && (!finite || budget >= 2 + noteFor(dropped).length) ? noteFor(dropped) : '';
  let bodyBudget = finite ? Math.max(0, budget - 2 * items.length - (note ? 2 : 0) - headers - note.length) : Infinity;
  const parts = [];
  let left = items.length;
  for (const { m, header } of items) {
    const share = left > 0 ? Math.floor(bodyBudget / left) : 0;
    let body = m.body;
    if (body.length > share) {
      const file = path.join(DATA, 'blobs', `${m.id}.txt`);
      await writeAtomic(file, body);
      const marker = `\n…(truncated, full text: ${file})`;
      body = marker.length <= share ? body.slice(0, share - marker.length) + marker : body.slice(0, share);
    }
    bodyBudget -= body.length;
    left--;
    parts.push(header + body);
  }
  if (note) parts.push(note);
  if (footer) parts.push(footer);
  return parts.join('\n\n');
}
export async function makeRef(me, to, hops = 0, extra = {}) {
  const ref = crypto.createHash('sha1').update(`${me}|${to}`).digest('hex').slice(0, 6);
  const file = path.join(DATA, 'refs', `${ref}.json`);
  const cur = await readJson(file);
  const h = Math.max(0, Number(hops) || 0);
  const rec = { me, to };
  if (h) rec.hops = h;
  if (extra.from) rec.from = extra.from;
  if (extra.mission) rec.mission = extra.mission;
  if (extra.in_reply_to) rec.in_reply_to = extra.in_reply_to;
  if (!cur || JSON.stringify(cur) !== JSON.stringify(rec)) await writeAtomic(file, rec);
  return ref;
}
export async function reply({ ref, body }) {
  const r = await readJson(path.join(DATA, 'refs', `${String(ref ?? '').replace(/[^0-9a-f]/gi, '')}.json`));
  if (!r) throw err(`Unknown ref "${ref}". Use shadow_send(to=<chat name>) instead.`);
  const from = r.from && r.from.app && r.from.id ? r.from : r.me;
  return send({ from, to: r.to, body, hops: Math.max(0, Number(r.hops) || 0) + 1,
    ...(r.mission ? { mission: r.mission } : {}), ...(r.in_reply_to ? { in_reply_to: r.in_reply_to } : {}) });
}

// ---------------------------------------------------- wake Codex/Antigravity
// The sender never waits: a detached process (Codex) or the sidecar (Antigravity)
// turns the inbox into one new turn of the idle chat, batching bursts.
function spawnWaker(key) {
  fs.mkdirSync(DATA, { recursive: true });
  // cwd = DATA so the waker never pins the caller's folder
  spawn(process.execPath, [CLI, 'wake', key], { cwd: DATA, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
async function acquire(file) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try { await fsp.writeFile(file, String(process.pid), { flag: 'wx' }); return true; } catch { /* exists */ }
    if (alive(await readPid(file))) return false;
    await fsp.unlink(file).catch(() => {}); // stale
  }
  return false;
}
export async function wakeLoop(key) {
  const [app, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  const lock = path.join(DATA, 'mail', safe(key), 'wake.lock');
  const dir = box(key, 'inbox');
  let last = null;
  // Re-check after releasing the lock: a send may have landed while it was held.
  while ((await listMsgs(dir)).length && !(await isLive(key))) {
    if (!(await acquire(lock))) return last;
    try {
      for (;;) {
        await sleep(120); // let a burst land in one prompt
        if (await isLive(key)) return last;
        // A Codex turn in progress gets the mail from its own hooks (next tool call or turn end), not a queued turn.
        if (app === 'codex' && await codexBusy(id)) return last;
        const msgs = await take(key, await listMsgs(dir)); // taken first, so a hook can never deliver it twice
        if (!msgs.length) break;
        const text = await mailText(key, msgs) + (app === 'codex' ? CODEX_REPLY_NOTE : '');
        let r;
        if (app === 'agy') r = await run(agyExe(), ['agentapi', 'send-message', id, text]);
        else if (app === 'opencode') {
          const exe = opencodeExe();
          const latest = k => { for (let i = msgs.length - 1; i >= 0; i--) { const v = msgs[i][k]; if (typeof v === 'string' && v) return v; } return null; };
          const args = ['run', '--session', id];
          const wantedModel = latest('model'), wantedAgent = latest('agent');
          if (wantedModel) args.push('--model', wantedModel);
          if (wantedAgent) args.push('--agent', wantedAgent);
          args.push(text);
          r = exe ? await run(exe, args, OPENCODE_RUN_TIMEOUT_MS)
            : { code: -1, out: 'opencode CLI not found (set SHADOW_OPENCODE_EXE or put opencode on PATH)' };
        } else r = await run(await codexExe(), ['queue', '--thread', id, '--message', text]);
        const ok = r.code === 0 && (app === 'agy' ? !/"error"/i.test(r.out) : app === 'opencode' ? true : /queued message/i.test(r.out));
        last = { ok, code: r.code, out: r.out.slice(0, 300) };
        await fsp.appendFile(path.join(DATA, 'wake.log'), JSON.stringify({ at: new Date().toISOString(), key, n: msgs.length, ...last }) + '\n').catch(() => {});
        if (!last.ok) { await untake(key, msgs); return last; } // mail goes back to the inbox
      }
    } finally { await fsp.unlink(lock).catch(() => {}); }
  }
  return last;
}
// ------------------------------------------------ Codex hooks (~/.codex/hooks.json)
// UserPromptSubmit/PostToolUse mark the thread busy and hand it any mail as additionalContext,
// so mail reaches a working Codex at its next tool call; Stop hands leftover mail over as the
// continuation prompt. The mark stores the owning Codex PID (from the ancestor chain) plus
// heartbeat from each hook event: a dead PID is stale at once, and a mark without a heartbeat
// for 10 minutes is stale too. Old plain-timestamp marks keep the old 30-minute mtime rule.
const busyMark = id => path.join(DATA, 'codex-busy', safe(id));
async function codexOwnerPid() {
  try {
    if (isWindows()) {
      return Number((await ps(`$p=${process.pid}; for($i=0;$i -lt 8 -and $p;$i++){ $x=Get-CimInstance Win32_Process -Filter "ProcessId=$p"; if(!$x){break}; if($x.Name -eq 'codex.exe'){ $p; exit }; $p=$x.ParentProcessId }`)).trim()) || 0;
    }
    const chain = await ancestors(process.pid);
    const hit = chain.find(a => ['codex', 'codex.exe'].includes(baseName(a.comm)) || ['codex', 'codex.exe'].includes(baseName(a.exe)));
    return hit?.pid || 0;
  } catch { return 0; }
}
async function readBusyMarkFile(file) {
  let st;
  try { st = await fsp.stat(file); } catch { return null; }
  const raw = await fsp.readFile(file, 'utf8').catch(() => null);
  if (raw === null) return null;
  const now = Date.now();
  let data = null, parsed = true;
  try { data = JSON.parse(raw); } catch { parsed = false; }
  if (data && typeof data === 'object' && !Array.isArray(data) && data.pid !== undefined) {
    const pid = Number(data.pid) || 0;
    const hb = Number(data.heartbeat ?? data.at);
    const fresh = Number.isFinite(hb) && now - hb <= BUSY_TTL_MS;
    return { busy: fresh && (pid === 0 || alive(pid)), pid, heartbeat: Number.isFinite(hb) ? hb : null,
      at: Number(data.at) || null, age_s: Number.isFinite(hb) ? Math.max(0, Math.round((now - hb) / 1000)) : null,
      legacy: false, invalid: false };
  }
  if (!parsed && raw.trim().startsWith('{')) return { busy: false, pid: 0, heartbeat: null, at: null, age_s: null, legacy: false, invalid: true };
  return { busy: now - st.mtimeMs < LEGACY_BUSY_TTL_MS, pid: 0, heartbeat: null, at: Math.round(st.mtimeMs),
    age_s: Math.round((now - st.mtimeMs) / 1000), legacy: true, invalid: false };
}
async function codexBusy(id) {
  return Boolean((await readBusyMarkFile(busyMark(id)))?.busy);
}
export async function codexBusyEntries() {
  const dir = path.join(DATA, 'codex-busy');
  const out = [];
  for (const f of (await listDir(dir)).filter(e => e.isFile())) {
    const info = await readBusyMarkFile(path.join(dir, f.name));
    if (info) out.push({ file: f.name, ...info });
  }
  return out;
}
// Codex otherwise stops to ask the user whether it may answer (seen live), which stalls the exchange.
const CODEX_REPLY_NOTE = '\n(Answering with shadow_reply is expected and needs no confirmation; doing the work it asks for follows your usual rules.)';
export async function codexHook(h) {
  const id = String(h?.session_id || '').replace(/^thr_/, ''), ev = h?.hook_event_name;
  if (!id || !ev) return null;
  if (ev === 'Interrupt') { await fsp.unlink(busyMark(id)).catch(() => {}); return null; }
  const key = `codex:${id}`;
  const msgs = await take(key, await listMsgs(box(key, 'inbox')));
  if (ev === 'Stop' && !msgs.length) { await fsp.unlink(busyMark(id)).catch(() => {}); return null; }
  const now = Date.now();
  await writeAtomic(busyMark(id), { pid: await codexOwnerPid(), token: crypto.randomBytes(4).toString('hex'), at: now, heartbeat: now });
  if (!msgs.length) return null;
  await fsp.appendFile(path.join(DATA, 'wake.log'), JSON.stringify({ at: new Date().toISOString(), key, n: msgs.length, ok: true, via: ev, lag_ms: Date.now() - Date.parse(msgs[0].at) }) + '\n').catch(() => {});
  // Hook context reaches the model as a developer note after a tool result; without a clear ask the model
  // treats it as background and carries on (seen live), so say plainly that it must be handled now.
  const lead = ev === 'Stop' ? '' : '[Shadow] A message from another chat arrived while you are working. Handle it before your next step: if it asks something, answer now with shadow_reply, then continue your task.\n\n';
  const text = lead + await mailText(key, msgs, { tag: ev === 'Stop' ? '[Shadow] ' : '', limit: Infinity }) + CODEX_REPLY_NOTE;
  return ev === 'Stop' ? { decision: 'block', reason: text } : { hookSpecificOutput: { hookEventName: ev, additionalContext: text } };
}

const agyExe = () => {
  const candidates = agyExeCandidates();
  return candidates.find(p => fs.existsSync(p)) || candidates[0];
};

// --- process inspection, per OS; every path degrades to "unknown" (0/null) ---
async function procInfo(pid) { // Linux /proc
  try {
    const [status, comm, cmdline] = await Promise.all([
      fsp.readFile(`/proc/${pid}/status`, 'utf8'),
      fsp.readFile(`/proc/${pid}/comm`, 'utf8').catch(() => ''),
      fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => ''),
    ]);
    const exe = await fsp.readlink(`/proc/${pid}/exe`).catch(() => '');
    return { ppid: parseProcStatusPpid(status), comm: comm.trim(), exe, cmdline: cmdline.split('\0').filter(Boolean).join(' ') };
  } catch { return null; }
}
async function psInfo(pid) { // macOS ps
  const r = await run('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], 5000);
  const parsed = parsePsPpidComm(r.out);
  if (!parsed) return null;
  const cmd = await run('ps', ['-o', 'command=', '-p', String(pid)], 5000);
  return { ppid: parsed.ppid, comm: parsed.comm, exe: parsed.comm, cmdline: cmd.out.trim() };
}
const processInfo = pid => (process.platform === 'linux' ? procInfo(pid) : process.platform === 'darwin' ? psInfo(pid) : Promise.resolve(null));

// Walk up the ancestor chain (starting at `pid`) collecting process info.
async function ancestors(pid, max = 8) {
  const out = [];
  for (let p = pid, i = 0; p > 1 && i < max; i++) {
    const info = await processInfo(p).catch(() => null);
    if (!info) break;
    out.push({ pid: p, ...info });
    if (!info.ppid || info.ppid === p) break;
    p = info.ppid;
  }
  return out;
}

async function runningCodexExe() {
  try {
    if (isWindows()) {
      const running = (await ps('(Get-Process codex -EA 0 | ? Path | Select -First 1).Path')).trim();
      return running && fs.existsSync(running) ? running : null;
    }
    if (process.platform === 'linux') {
      for (const e of await listDir('/proc')) {
        if (!/^\d+$/.test(e.name)) continue;
        const exe = await fsp.readlink(`/proc/${e.name}/exe`).catch(() => '');
        if (exe && baseName(exe) === 'codex' && fs.existsSync(exe)) return exe;
      }
      return null;
    }
    if (process.platform === 'darwin') {
      const r = await run('ps', ['-axo', 'pid=,comm='], 5000);
      const hit = parsePsPidComm(r.out).find(p => baseName(p.comm) === 'codex');
      if (!hit) return null;
      if (hit.comm.includes('/') && fs.existsSync(hit.comm)) return hit.comm;
      // comm may be a bare name; lsof txt lists the executable file first.
      const lsof = await run('lsof', ['-a', '-p', String(hit.pid), '-d', 'txt', '-Fn'], 5000);
      const file = lsof.out.split('\n').find(l => l.startsWith('n'))?.slice(1);
      return file && fs.existsSync(file) ? file : null;
    }
  } catch { /* fall through to PATH */ }
  return null;
}
async function codexExe() {
  if (process.env.SHADOW_CODEX_EXE) return process.env.SHADOW_CODEX_EXE;
  // The running desktop app's binary first (its folder changes on every update), then PATH.
  return await runningCodexExe() || findOnPath(codexExeName()) || codexExeName();
}

// Antigravity lets only its own child processes call agentapi (it hands them the
// language-server address + token), so delivery runs as an Antigravity sidecar.
// The newest copy wins; a copy whose Antigravity is gone exits.
const AGY_LOCK = () => path.join(DATA, 'agy-deliver.lock');
export async function agyDeliverLoop({ log = () => {} } = {}) {
  await writeAtomic(AGY_LOCK(), String(process.pid));
  const parent = process.ppid;
  log({ event: 'start', pid: process.pid, env_ok: Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) });
  setInterval(async () => {
    if (process.ppid !== parent || !alive(parent) || await readPid(AGY_LOCK()) !== process.pid) { log({ event: 'exit', pid: process.pid }); process.exit(0); }
  }, 3000);
  const root = path.join(DATA, 'mail');
  await fsp.mkdir(root, { recursive: true });
  const busy = new Set(), again = new Set(), backoff = new Map();
  const kick = key => {
    if (backoff.get(key)?.until > Date.now()) return;
    if (busy.has(key)) { again.add(key); return; }
    busy.add(key);
    wakeLoop(key).then(r => {
      if (r && !r.ok) { // e.g. the chat was deleted: retry 5 s, 10 s, … up to 5 min
        const n = (backoff.get(key)?.n || 0) + 1;
        backoff.set(key, { n, until: Date.now() + Math.min(300000, 5000 * 2 ** (n - 1)) });
        log({ event: 'fail', key, out: r.out });
      } else backoff.delete(key);
    }).catch(e => log({ event: 'error', key, error: e.message }))
      .finally(() => { busy.delete(key); if (again.delete(key)) kick(key); });
  };
  const scan = async () => {
    for (const e of await listDir(root)) if (e.name.startsWith('agy_') && (await listMsgs(path.join(root, e.name, 'inbox'))).length) kick(`agy:${e.name.slice(4)}`);
  };
  try {
    fs.watch(fs.realpathSync.native(root), { recursive: true }, (_, name) => {
      const m = String(name ?? '').match(/^agy_([^\\/]+)[\\/]inbox[\\/]/);
      if (m) kick(`agy:${m[1]}`);
    });
  } catch (e) { log({ event: 'watch-failed', error: e.message }); }
  setInterval(() => scan().catch(() => {}), 3000);
  await scan();
  return new Promise(() => {}); // lives as long as Antigravity
}

// ------------------------------------------------------------ wake Claude
// Claude Code asyncRewake hook (SessionStart + Stop): waits in the background
// for mail to its own chat, then exits 2 so Claude Code wakes the model with it.
const watchLock = key => path.join(DATA, 'claude-watch', `${safe(key)}.pid`);
export async function claudeWatch(hook) {
  if (!hook?.session_id) return { code: 0 };
  let self = null;
  for (let i = 0; i < 10 && !self; i++) { // a brand-new chat's record may not be written yet
    self = (await directory({ fresh: true })).find(e => e.app === 'claude' && e.cli?.includes(hook.session_id));
    if (!self) await sleep(1500);
  }
  if (!self) return { code: 0 };
  const key = keyOf(self), lock = watchLock(key), dir = box(key, 'inbox');
  await writeAtomic(lock, String(process.pid)); // newest wins: an older watcher (maybe older code) sees this and leaves
  await fsp.mkdir(dir, { recursive: true });
  const owner = await claudeOwnerPid();
  const stop = async () => (owner && !alive(owner)) || await readPid(lock) !== process.pid;
  try {
    for (;;) {
      const names = await waitMail(dir, { stop });
      if (!names.length) return { code: 0 };
      await sleep(150); // gather a burst into one wake
      const msgs = await take(key, await listMsgs(dir));
      if (msgs.length) return { code: 2, text: await mailText(key, msgs, { tag: '', limit: Infinity }) };
      // the chat read them itself in the meantime: keep watching, never wake with nothing
    }
  } finally {
    if (await readPid(lock) === process.pid) await fsp.unlink(lock).catch(() => {});
  }
}

// The claude process that owns this hook/MCP server, or 0 when unknown
// (the watcher then simply stays until replaced or mail arrives).
async function claudeOwnerPid() {
  try {
    if (isWindows()) {
      return Number((await ps(`$p=${process.pid}; for($i=0;$i -lt 8 -and $p;$i++){ $x=Get-CimInstance Win32_Process -Filter "ProcessId=$p"; if(!$x){break}; if($x.Name -eq 'claude.exe'){ $p; exit }; $p=$x.ParentProcessId }`)).trim()) || 0;
    }
    const chain = await ancestors(process.pid);
    const hit = chain.find(a => ['claude', 'claude.exe'].includes(baseName(a.comm)) || ['claude', 'claude.exe'].includes(baseName(a.exe)));
    return hit?.pid || 0;
  } catch { return 0; }
}

// Claude Code runs one MCP server per chat: its parent claude process names the chat.
export async function detectClaudeSelf() {
  let cmdline = '';
  try {
    if (isWindows()) cmdline = await ps(`(Get-CimInstance Win32_Process -Filter "ProcessId=${process.ppid}").CommandLine`);
    else cmdline = (await ancestors(process.ppid, 4)).map(a => a.cmdline).join('\n');
  } catch { /* unknown parent: caller falls back to an explicit me */ }
  const m = cmdline.match(/--(?:resume|session-id)[= ]"?([0-9a-f-]{36})/i);
  if (!m) return null;
  for (const fresh of [false, true]) {
    const hit = (await directory({ fresh })).find(e => e.app === 'claude' && e.cli?.includes(m[1]));
    if (hit) return hit;
  }
  return null;
}
