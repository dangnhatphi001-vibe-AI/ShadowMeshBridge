#!/usr/bin/env node
// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Shadow CLI, for apps and agents without MCP.
//   node shadow.mjs send    --me <name> --to <name> [--to …] (--body "…" | --body-file f) [--no-wake] [--model p/m#variant] [--agent name]
//   node shadow.mjs reply   --ref <ref> (--body "…" | --body-file f)
//   node shadow.mjs inbox   --me <name> [--wait <seconds>] [--peek]
//   node shadow.mjs status  [--me <name>] [--state idle|working|busy|waiting] [--task "…"] [--ttl <seconds>] [--clear] [--all]
//   node shadow.mjs find    [name]
//   node shadow.mjs history --me <name> [--with <name>] [--limit n]
//   node shadow.mjs name    <custom name>    mailbox for a UI that has no chat title
//   node shadow.mjs mission <task> [--to opencode] [--directory project] [--model p/m#variant] [--agent name] [--title text] [--fallback-model p/m] [--watch] [--timeout s]
//   node shadow.mjs missions | mission show <id> | mission open <id> [--dry-run] | mission watch <id>
//   node shadow.mjs doctor  check install, stores, presence, locks and recent logs
//   node shadow.mjs scan | install | uninstall | doctor --all   universal harness installer
// Internal: wake <key> (Codex/OpenCode), agy-deliver (Antigravity sidecar), claude-watch (Claude hook), codex-hook (Codex hooks).
import fs from 'node:fs';
import * as nx from './shadow-core.mjs';

const [cmd, ...argv] = process.argv.slice(2);
const UNIVERSAL_COMMANDS = new Set(['scan', 'install', 'uninstall']);
const isUniversal = UNIVERSAL_COMMANDS.has(cmd) || (cmd === 'doctor' && argv.includes('--all'));

if (isUniversal) {
  try {
    const { runUniversal } = await import('./universal.mjs');
    process.exitCode = await runUniversal(cmd, argv);
  } catch (e) {
    process.stderr.write(`shadow: ${e.message}\n`);
    process.exitCode = 1;
  }
} else {
  const opt = { to: [], 'fallback-model': [], _: [] };
  const BOOL = new Set(['peek', 'no-wake', 'clear', 'all', 'doctor', 'watch', 'help', 'json', 'new-session', 'dry-run']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) opt._.push(a);
    else if (BOOL.has(a.slice(2))) opt[a.slice(2)] = true;
    else if (a === '--to') opt.to.push(argv[++i]);
    else if (a === '--fallback-model') opt['fallback-model'].push(argv[++i]);
    else opt[a.slice(2)] = argv[++i];
  }
  const me = opt.me || process.env.SHADOW_ME;
  const body = () => (opt['body-file'] ? fs.readFileSync(opt['body-file'], 'utf8') : opt.body);
  const print = r => process.stdout.write(JSON.stringify(r, null, 1) + '\n');
  const withSelection = e => ({ ...(e.model ? { model: e.model } : {}), ...(e.agent ? { agent: e.agent } : {}) });

  try {
    switch (cmd) {
      case 'send': print(await nx.send({ from: me, to: opt.to, body: body(), wake: !opt['no-wake'], model: opt.model, agent: opt.agent })); break;
      case 'reply': print(await nx.reply({ ref: opt.ref, body: body() })); break;
      case 'inbox': print(await nx.inbox(me, { wait: Number(opt.wait) || 0, peek: Boolean(opt.peek) })); break;
      case 'status': print(await nx.status(me, { state: opt.state, task: opt.task, clear: Boolean(opt.clear),
        ttl: Number(opt.ttl) || 0, includeStale: Boolean(opt.all) })); break;
      case 'history': print(await nx.history(me, { peer: opt.with, limit: Number(opt.limit) || 20 })); break;
      case 'name': { const e = await nx.registerName(opt._.join(' ')); print({ me: nx.label(e), key: nx.keyOf(e) }); break; }
      case 'find':
        if (opt._.length) {
          try {
            const e = await nx.resolve(opt._.join(' ')), live = await nx.liveStatuses();
            print({ match: { key: nx.keyOf(e), title: nx.label(e), ...(e.directory ? { directory: e.directory } : {}), ...withSelection(e), ...(live[nx.keyOf(e)] ? { status: live[nx.keyOf(e)] } : {}) }, same_title: e.others || [] });
          }
          catch (e) { print({ match: null, note: e.message, candidates: e.candidates || [] }); }
        } else {
          const [chats, live] = [await nx.directory(), await nx.liveStatuses()];
          const list = chats.filter(e => !e.archived && e.title).sort((x, y) => y.active - x.active).slice(0, 30);
          print(list.map(e => ({ key: nx.keyOf(e), title: e.title, app: nx.APP_LABEL[e.app], ...(e.directory ? { directory: e.directory } : {}), ...withSelection(e), ...(live[nx.keyOf(e)] ? { status: live[nx.keyOf(e)] } : {}) })));
        }
        break;
      case 'missions': {
        const { listMissions } = await import('./missions.mjs');
        print(await listMissions());
        break;
      }
      case 'mission': {
        const { createMission, getMission, openMission, watchMission, listMissions, formatWatch, missionReceipt } = await import('./missions.mjs');
        const sub = opt._[0];
        if (sub === 'show') { print(await getMission(opt._[1])); break; }
        if (sub === 'list') { print(await listMissions()); break; }
        if (sub === 'open') {
          const r = await openMission(opt._[1], { dryRun: Boolean(opt['dry-run']) });
          print(r);
          if (!r.opened && !r.dry_run) process.exitCode = 1;
          break;
        }
        if (sub === 'watch') {
          await watchMission(opt._[1], { timeoutMs: (Number(opt.timeout) || 300) * 1000 });
          break;
        }
        const rec = await createMission({
          task: opt._.join(' '), to: opt.to[0] || 'opencode', model: opt.model, agent: opt.agent, title: opt.title,
          fallbackModels: opt['fallback-model'], directory: opt.directory, watch: Boolean(opt.watch), detach: !opt.watch,
          onEvent: opt.watch ? r => process.stdout.write(`${formatWatch(r)}\n`) : null,
        });
        if (opt.watch) process.stdout.write(`${missionReceipt(rec)}\n`);
        else print(rec);
        break;
      }
      case 'mission-run': {
        const { runMission } = await import('./missions.mjs');
        await runMission(opt._[0]);
        break;
      }
      case 'doctor': {
        const { doctor } = await import('./doctor.mjs');
        process.exitCode = await doctor();
        break;
      }
      case 'wake': await nx.wakeLoop(opt._[0]); break;
      case 'agy-deliver': { // never dies on an error: Antigravity would only restart it
        const log = o => fs.appendFile(`${nx.DATA}/agy-deliver.log`, JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n', () => {});
        process.on('uncaughtException', e => log({ event: 'uncaught', error: e.message }));
        process.on('unhandledRejection', e => log({ event: 'unhandled', error: String(e?.message || e) }));
        await nx.agyDeliverLoop({ log });
        break;
      }
      case 'claude-watch': { // exit 2 + stderr = wake this Claude chat with the mail
        let raw = '';
        for await (const c of process.stdin) raw += c;
        let hook = null; try { hook = JSON.parse(raw); } catch { /* no hook input */ }
        const r = await nx.claudeWatch(hook);
        if (r.code === 2) process.stderr.write(r.text);
        process.exitCode = r.code; // let stderr flush before exiting
        break;
      }
      case 'codex-hook': { // Codex hooks: JSON on stdout puts mail into the running turn
        let raw = '';
        for await (const c of process.stdin) raw += c;
        let hook = null; try { hook = JSON.parse(raw); } catch { /* no hook input */ }
        const r = await nx.codexHook(hook);
        if (r) process.stdout.write(JSON.stringify(r));
        break;
      }
      default: {
        const lines = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n');
        const help = [];
        for (let i = 1; i < lines.length && lines[i].startsWith('//'); i++) help.push(lines[i]);
        process.stdout.write(help.join('\n') + '\n');
        process.exitCode = cmd ? 1 : 0;
      }
    }
  } catch (e) {
    print({ error: e.message, candidates: e.candidates,
      ...(e.code ? { code: e.code } : {}), ...(e.mission_id ? { mission_id: e.mission_id } : {}) });
    process.exitCode = 1;
  }
}
