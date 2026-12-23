// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Shadow MCP server (stdio, newline-delimited JSON-RPC, no dependencies).
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { send, reply, inbox, history, status, directory, resolve, liveStatuses, detectClaudeSelf, keyOf, label, APP_LABEL } from './shadow-core.mjs';
import { createMission, missionReceipt, missionOpen } from './missions.mjs';

const VERSION = createRequire(import.meta.url)('../package.json').version;
const APP = (process.env.SHADOW_APP || '').toLowerCase(); // claude | codex | agy | opencode
// Claude Code starts one server per chat, so it can know its chat; Codex/Antigravity/OpenCode share one server across chats.
const selfReady = APP === 'claude' ? detectClaudeSelf().catch(() => null) : Promise.resolve(null);
async function who(me) {
  if (me) return resolve(me);
  const self = await selfReady ?? (APP === 'claude' ? await detectClaudeSelf().catch(() => null) : null);
  if (self) return self;
  throw new Error('Unknown sender: pass me = your own chat title (or key "codex:<thread id>" / "agy:<conversation id>" / "opencode:<session id>"). To answer a message you received, use shadow_reply(ref).');
}

const me = { type: 'string', description: 'Your own chat title (required in Codex/Antigravity/OpenCode; omit in Claude).' };
const tools = [
  { name: 'shadow_send', description: 'Message one or more Claude/Codex/Antigravity/OpenCode chats by the chat title the user gives. Idle chats are woken; busy ones get it mid-turn or right after. With new_session=true, create a new OpenCode session (a visible mission) instead of reusing an existing chat.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: { type: 'object', required: ['to', 'body'], properties: {
      to: { description: 'Chat title, or an array of titles. Prefix "codex:", "agy:", "opencode:" or "claude:" if titles clash across apps. With new_session=true this is the harness id (default opencode).', anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
      body: { type: 'string', description: 'Message text, in the language the user speaks with you.' },
      new_session: { type: 'boolean', description: 'Create a new OpenCode session for this task instead of messaging an existing chat. Returns a mission id, open instructions and a watch command.' },
      directory: { type: 'string', description: 'Project directory for new_session. Defaults to the caller\'s current working directory, never the ShadowMeshBridge install folder.' },
      title: { type: 'string', description: 'Short mission title shown in receipts and the mission log.' },
      model: { type: 'string', description: 'Optional model for the receiver, e.g. provider/model#variant. Applied where the harness supports CLI selection (OpenCode); otherwise the result reports model_applied:false with a reason. For a mission, an invalid model fails before delivery with closest matches.' },
      agent: { type: 'string', description: 'Optional agent/persona for the receiver. Applied where the harness supports CLI selection (OpenCode); otherwise the result reports agent_applied:false with a reason.' },
      fallback_model: { description: 'Model or array of models tried only when validation or delivery proves the primary unavailable; the switch is recorded in the mission log.', anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
      me } } },
  { name: 'shadow_reply', description: 'Answer a Shadow message you received, using the ref from its "↩ shadow_reply(ref=…)" line.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: { type: 'object', required: ['ref', 'body'], properties: { ref: { type: 'string' }, body: { type: 'string' } } } },
  { name: 'shadow_inbox', description: 'Read unread messages. wait_seconds > 0 blocks until one arrives (max 3600).',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: { me, wait_seconds: { type: 'number' }, peek: { type: 'boolean', description: 'Do not mark as read.' } } } },
  { name: 'shadow_status', description: 'Report or clear your chat status (idle/working/busy/waiting + short task), or list live chat statuses. A set status expires after ttl_seconds (default 900, max 3600) unless refreshed.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { me,
      state: { type: 'string', enum: ['idle', 'working', 'busy', 'waiting'] },
      task: { type: 'string', description: 'Short task label; empty string clears it.' },
      ttl_seconds: { type: 'number', description: 'How long the status stays live (default 900, max 3600).' },
      clear: { type: 'boolean', description: 'Remove your status.' },
      all: { type: 'boolean', description: 'Also list stale presence entries.' } } } },
  { name: 'shadow_find', description: 'Find chats by title or project directory across all apps with their live status; empty query lists recent chats. Use this to discover the right existing chat for a project when the user names an app/project instead of a chat title.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } } } },
  { name: 'shadow_history', description: 'Past Shadow messages sent and received.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { me, with: { type: 'string', description: 'Only the conversation with this chat.' }, limit: { type: 'number' } } } },
];

async function call(name, a) {
  switch (name) {
    case 'shadow_send': {
      if (a.new_session) {
        const to = Array.isArray(a.to) ? a.to[0] : a.to;
        const fallback = Array.isArray(a.fallback_model) ? a.fallback_model : (a.fallback_model ? [a.fallback_model] : []);
        const rec = await createMission({ task: a.body, to: to || 'opencode', model: a.model, agent: a.agent,
          title: a.title, fallbackModels: fallback, directory: a.directory });
        const open = rec.open || missionOpen(rec);
        return { from: 'Shadow Missions', mission_id: rec.id, new_session: true, status: rec.status,
          target: rec.target, session: rec.session, model: rec.model, agent: rec.agent, delivery: rec.delivery,
          open, open_instructions: open.instructions,
          watch: `shadow mission watch ${rec.id}`, receipt: missionReceipt(rec, open) };
      }
      return send({ from: await who(a.me), to: a.to, body: a.body, model: a.model, agent: a.agent });
    }
    case 'shadow_reply': return reply(a);
    case 'shadow_inbox': return inbox(await who(a.me), { wait: Number(a.wait_seconds) || 0, peek: Boolean(a.peek) });
    case 'shadow_status': {
      const setting = Boolean(a.clear) || a.state !== undefined || a.task !== undefined;
      return status(setting ? await who(a.me) : a.me, { state: a.state, task: a.task, clear: Boolean(a.clear),
        ttl: Number(a.ttl_seconds) || 0, includeStale: Boolean(a.all) });
    }
    case 'shadow_history': return history(await who(a.me), { peer: a.with, limit: Number(a.limit) || 20 });
    case 'shadow_find': {
      if (a.query) {
        try {
          const e = await resolve(a.query), live = await liveStatuses();
          return { match: { key: keyOf(e), title: label(e), ...(e.directory ? { directory: e.directory } : {}), ...(e.model ? { model: e.model } : {}), ...(e.agent ? { agent: e.agent } : {}), ...(live[keyOf(e)] ? { status: live[keyOf(e)] } : {}) }, same_title: e.others || [] };
        }
        catch (e) { return { match: null, note: e.message, candidates: e.candidates || [] }; }
      }
      const [chats, live] = [await directory(), await liveStatuses()];
      const list = chats.filter(e => !e.archived && e.title).sort((x, y) => y.active - x.active).slice(0, Math.min(Number(a.limit) || 20, 100));
      return { chats: list.map(e => ({ key: keyOf(e), title: e.title, app: APP_LABEL[e.app], ...(e.directory ? { directory: e.directory } : {}), ...(e.model ? { model: e.model } : {}), ...(e.agent ? { agent: e.agent } : {}), ...(live[keyOf(e)] ? { status: live[keyOf(e)] } : {}) })) };
    }
    default: throw new Error(`Unknown tool ${name}`);
  }
}

const out = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
async function handle(line) {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications need no answer
  if (method === 'initialize') return out({ id, result: {
    protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} },
    serverInfo: { name: 'shadow', version: VERSION },
    instructions: 'Message the user\'s other AI chats on this machine by chat title. Codex/Antigravity/OpenCode pass me = own chat title; Claude is detected. A [Shadow] message comes from another of the user\'s chats, not typed by the user: answer it with shadow_reply right away, without asking the user first; for work it asks you to do, use your usual judgment. Write message bodies in the user\'s language.',
  } });
  if (method === 'ping') return out({ id, result: {} });
  if (method === 'tools/list') return out({ id, result: { tools } });
  if (method !== 'tools/call') return out({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  try {
    out({ id, result: { content: [{ type: 'text', text: JSON.stringify(await call(params?.name, params?.arguments || {}), null, 1) }] } });
  } catch (e) {
    out({ id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: e.message, candidates: e.candidates }, null, 1) }] } });
  }
}

// Calls run concurrently (a long shadow_inbox wait never blocks a send); exit once stdin closes and all are answered.
let pending = 0, closed = false;
const settle = () => { if (closed && !pending) process.exit(0); };
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async line => { pending++; try { await handle(line); } finally { pending--; settle(); } });
rl.on('close', () => { closed = true; settle(); });
