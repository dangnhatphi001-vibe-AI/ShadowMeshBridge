// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Universal harness registry: detection, config path resolution and status.
// Paths are resolved from an explicit { platform, env, home } context so they
// can be unit-tested with Windows, Linux and macOS fixture homes.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { agyExeCandidates, findOnPath, opencodePaths, samePath, shellQuote, symlinkType } from './platform.mjs';
import { parseJsonc, setJsoncPath, deleteJsoncPath, getPathValue, stringifyStyled } from './jsonc.mjs';

const slashes = p => (process.platform === 'win32' ? String(p).replace(/\\/g, '/') : String(p));
export const ROOT = slashes(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
export const NODE = slashes(process.execPath);
export const MCP_PATH = `${ROOT}/scripts/shadow-mcp.mjs`;
export const CLI_PATH = `${ROOT}/scripts/shadow.mjs`;

export function makeContext(opts = {}) {
  const platform = opts.platform || process.platform;
  const env = opts.env || process.env;
  let home = opts.home;
  if (!home) {
    if (platform === 'win32') home = env.USERPROFILE || env.HOME || os.homedir();
    else home = env.HOME || os.homedir();
  }
  const root = opts.root || ROOT;
  return {
    platform, env, home, root,
    node: opts.node || NODE,
    mcp: opts.mcp || MCP_PATH,
    cli: opts.cli || CLI_PATH,
    data: env.SHADOW_DATA_DIR || path.join(root, 'data'),
  };
}

export const pjoin = (platform, ...parts) => (platform === 'win32' ? path.win32.join : path.posix.join)(...parts);
const h = (c, ...parts) => pjoin(c.platform, c.home, ...parts);
const xdgConfig = c => c.env.XDG_CONFIG_HOME || h(c, '.config');
const appSupport = c => pjoin(c.platform, c.home, 'Library', 'Application Support');
const localData = c => (c.platform === 'win32' ? (c.env.LOCALAPPDATA || h(c, 'AppData', 'Local')) : appSupport(c));
const vscodeUserDir = c => {
  if (c.platform === 'win32') return pjoin('win32', c.env.APPDATA || h(c, 'AppData', 'Roaming'), 'Code', 'User');
  if (c.platform === 'darwin') return pjoin('darwin', appSupport(c), 'Code', 'User');
  return pjoin('linux', xdgConfig(c), 'Code', 'User');
};
const vscodeGlobal = (c, publisher) => pjoin(c.platform, vscodeUserDir(c), 'globalStorage', publisher);
const vsExtensions = c => h(c, '.vscode', 'extensions');
const hasDirPrefix = (dir, prefix) => {
  try { return fs.readdirSync(dir).some(n => n.startsWith(prefix)); } catch { return false; }
};
const hasAny = (...paths) => paths.find(p => p && fs.existsSync(p));
const jetbrainsDirs = c => {
  if (c.platform === 'win32') return [pjoin('win32', c.env.APPDATA || h(c, 'AppData', 'Roaming'), 'JetBrains'), pjoin('win32', c.env.LOCALAPPDATA || h(c, 'AppData', 'Local'), 'JetBrains')];
  if (c.platform === 'darwin') return [pjoin('darwin', appSupport(c), 'JetBrains')];
  return [pjoin('linux', xdgConfig(c), 'JetBrains'), pjoin('linux', c.env.XDG_DATA_HOME || h(c, '.local', 'share'), 'JetBrains')];
};
const androidStudioDirs = c => {
  if (c.platform === 'win32') return [pjoin('win32', c.env.APPDATA || h(c, 'AppData', 'Roaming'), 'Google')];
  if (c.platform === 'darwin') return [pjoin('darwin', appSupport(c), 'Google')];
  return [pjoin('linux', xdgConfig(c), 'Google'), pjoin('linux', c.env.XDG_DATA_HOME || h(c, '.local', 'share'), 'Google')];
};
const zedDir = c => (c.platform === 'win32' ? pjoin('win32', c.env.APPDATA || h(c, 'AppData', 'Roaming'), 'Zed') : pjoin(c.platform, xdgConfig(c), 'zed'));
const ocPaths = c => opencodePaths({ platform: c.platform, env: c.env, home: c.home });

const defs = [];
const add = def => {
  const d = { capabilities: { model: 'session', agent: 'session' }, ...def };
  defs.push(d);
  return d;
};

// ----------------------------------------------------------------- Tier 1
add({
  id: 'claude', label: 'Claude Code', tier: 1, adapter: 'claude',
  detectPaths: c => [h(c, '.claude'), h(c, '.claude.json')],
  commands: ['claude'],
  configFiles: c => [h(c, '.claude.json'), h(c, '.claude', 'settings.json')],
  skillsDir: c => h(c, '.claude', 'skills'),
});
add({
  id: 'codex', label: 'Codex', tier: 1, adapter: 'codex',
  detectPaths: c => [h(c, '.codex')],
  commands: ['codex'],
  configFiles: c => [h(c, '.codex', 'config.toml'), h(c, '.codex', 'hooks.json')],
  skillsDir: c => h(c, '.codex', 'skills'),
});
add({
  id: 'agy', label: 'Antigravity', tier: 1, adapter: 'agy', aliases: ['antigravity'],
  detectPaths: c => [h(c, '.gemini', 'antigravity'), ...agyExeCandidates({ platform: c.platform, env: c.env, home: c.home })],
  commands: [],
  configFiles: c => [h(c, '.gemini', 'config', 'mcp_config.json'), h(c, '.gemini', 'config', 'config.json')],
  skillsDir: c => h(c, '.gemini', 'config', 'skills'),
});
add({
  id: 'opencode', label: 'OpenCode', tier: 1, adapter: 'opencode',
  capabilities: { model: 'cli', agent: 'cli' },
  detectPaths: c => [ocPaths(c).config, ocPaths(c).db, h(c, '.opencode')],
  commands: ['opencode'],
  configFiles: c => [pjoin(c.platform, ocPaths(c).config, 'opencode.json')],
  skillsDir: c => ocPaths(c).skills,
});

// ----------------------------------------------------------------- Tier 2: real adapters (documented formats)
const jsonDef = (id, label, extra) => add({
  id, label, tier: 2, adapter: 'json', ...extra,
});
jsonDef('cursor', 'Cursor', {
  aliases: ['cursor-ai'],
  configFiles: c => [h(c, '.cursor', 'mcp.json')],
  detectPaths: c => [h(c, '.cursor')], commands: ['cursor'],
  container: ['mcpServers'], shape: 'direct',
});
jsonDef('vscode', 'VS Code + GitHub Copilot', {
  aliases: ['vs-code', 'code', 'vscode-copilot', 'github-copilot'],
  configFiles: c => [pjoin(c.platform, vscodeUserDir(c), 'mcp.json')],
  detectPaths: c => [vscodeUserDir(c), h(c, '.vscode')], commands: ['code'],
  container: ['servers'], shape: 'stdio',
});
jsonDef('copilot', 'GitHub Copilot CLI', {
  aliases: ['copilot-cli', 'gh-copilot'],
  configFiles: c => [h(c, '.copilot', 'mcp-config.json')],
  detectPaths: c => [h(c, '.copilot')], commands: ['copilot'],
  container: ['mcpServers'], shape: 'copilot',
});
jsonDef('windsurf', 'Windsurf / Devin Desktop', {
  aliases: ['devin-desktop', 'codeium'],
  configFiles: c => [h(c, '.codeium', 'windsurf', 'mcp_config.json'), h(c, '.devin', 'mcp_config.json')],
  detectPaths: c => [h(c, '.codeium', 'windsurf'), h(c, '.devin')], commands: ['windsurf'],
  container: ['mcpServers'], shape: 'direct',
});
jsonDef('zed', 'Zed', {
  configFiles: c => [pjoin(c.platform, zedDir(c), 'settings.json')],
  detectPaths: c => [zedDir(c)], commands: ['zed'],
  container: ['context_servers'], shape: 'zed',
});
jsonDef('cline', 'Cline', {
  aliases: ['claude-dev'],
  configFiles: c => [h(c, '.cline', 'cline_mcp_settings.json'), pjoin(c.platform, vscodeGlobal(c, 'saoudrizwan.claude-dev'), 'settings', 'cline_mcp_settings.json')],
  detectPaths: c => [h(c, '.cline'), vscodeGlobal(c, 'saoudrizwan.claude-dev')], commands: [],
  extraDetect: c => hasDirPrefix(vsExtensions(c), 'saoudrizwan.claude-dev') && 'VS Code extension storage',
  container: ['mcpServers'], shape: 'direct',
});
jsonDef('roo', 'Roo Code', {
  aliases: ['roo-code', 'roocode'],
  configFiles: c => [h(c, '.roo', 'mcp.json'), pjoin(c.platform, vscodeGlobal(c, 'rooveterinaryinc.roo-cline'), 'settings', 'mcp_settings.json'), pjoin(c.platform, vscodeGlobal(c, 'rooveterinaryinc.roo-code'), 'settings', 'mcp_settings.json')],
  detectPaths: c => [h(c, '.roo'), vscodeGlobal(c, 'rooveterinaryinc.roo-cline'), vscodeGlobal(c, 'rooveterinaryinc.roo-code')], commands: [],
  extraDetect: c => (hasDirPrefix(vsExtensions(c), 'rooveterinaryinc.roo-')) && 'VS Code extension storage',
  container: ['mcpServers'], shape: 'direct',
});
jsonDef('kilo', 'Kilo Code', {
  aliases: ['kilo-code', 'kilocode'],
  configFiles: c => [pjoin(c.platform, xdgConfig(c), 'kilo', 'kilo.jsonc')],
  detectPaths: c => [pjoin(c.platform, xdgConfig(c), 'kilo')], commands: ['kilo'],
  container: ['mcp'], shape: 'opencode-local', jsonc: true,
});
jsonDef('gemini', 'Gemini CLI', {
  aliases: ['gemini-cli', 'gemini'],
  configFiles: c => [h(c, '.gemini', 'settings.json')],
  detectPaths: c => [h(c, '.gemini', 'settings.json')], commands: ['gemini'],
  extraDetect: c => {
    const dir = h(c, '.gemini');
    if (!fs.existsSync(dir)) return false;
    if (fs.existsSync(h(c, '.gemini', 'antigravity')) || fs.existsSync(h(c, '.gemini', 'config'))) return false;
    return dir;
  },
  container: ['mcpServers'], shape: 'direct',
});
jsonDef('qwen', 'Qwen Code', {
  aliases: ['qwen-code', 'qwen-cli'],
  configFiles: c => [h(c, '.qwen', 'settings.json')],
  detectPaths: c => [h(c, '.qwen')], commands: ['qwen'],
  container: ['mcpServers'], shape: 'direct',
});
jsonDef('crush', 'Crush', {
  aliases: ['charm-crush'],
  configFiles: c => [pjoin(c.platform, xdgConfig(c), 'crush', 'crush.json')],
  detectPaths: c => [pjoin(c.platform, xdgConfig(c), 'crush')], commands: ['crush'],
  container: ['mcp'], shape: 'crush',
});
add({
  id: 'goose', label: 'Goose', tier: 2, adapter: 'goose',
  configFiles: c => [pjoin(c.platform, xdgConfig(c), 'goose', 'config.yaml')],
  detectPaths: c => [pjoin(c.platform, xdgConfig(c), 'goose')], commands: ['goose'],
});
jsonDef('kiro', 'Kiro', {
  aliases: ['kiro-cli', 'kiro-ide'],
  configFiles: c => [h(c, '.kiro', 'settings', 'mcp.json')],
  detectPaths: c => [h(c, '.kiro')], commands: ['kiro'],
  container: ['mcpServers'], shape: 'direct',
});

// ----------------------------------------------------------------- Tier 2: manual (vendor format not documented precisely)
const manual = (id, label, detectPaths, commands = [], aliases = [], extraDetect) => add({ id, label, tier: 2, adapter: 'manual', detectPaths, commands, aliases, extraDetect });
manual('continue', 'Continue', c => [h(c, '.continue')], ['cn'], ['continue-dev', 'continue-cli']);
manual('kimi', 'Kimi Code CLI', c => [h(c, '.kimi')], ['kimi'], ['kimi-cli']);
manual('amp', 'Amp', c => [pjoin(c.platform, xdgConfig(c), 'amp'), h(c, '.amp')], ['amp'], ['sourcegraph-amp']);
manual('trae', 'Trae', c => [h(c, '.trae'), pjoin('win32', c.env.APPDATA || h(c, 'AppData', 'Roaming'), 'Trae'), pjoin(c.platform, xdgConfig(c), 'Trae'), pjoin('darwin', appSupport(c), 'Trae')], ['trae']);
manual('augment', 'Augment / Auggie', c => [h(c, '.augment')], ['auggie', 'augment'], ['auggie']);
manual('factory', 'Factory Droid', c => [h(c, '.factory')], ['droid'], ['factory-droid']);
manual('warp', 'Warp', c => [h(c, '.warp'), ...(c.platform === 'win32' ? [pjoin('win32', c.env.LOCALAPPDATA || h(c, 'AppData', 'Local'), 'warp')] : c.platform === 'darwin' ? [pjoin('darwin', appSupport(c), 'dev.warp.Warp-Stable')] : [pjoin('linux', c.env.XDG_DATA_HOME || h(c, '.local', 'share'), 'warp-terminal')])], ['warp']);
manual('junie', 'Junie', c => [h(c, '.junie'), ...jetbrainsDirs(c)], ['junie']);
manual('jetbrains', 'JetBrains AI Assistant', c => jetbrainsDirs(c), [], ['jetbrains-ai', 'idea', 'pycharm', 'webstorm']);
manual('androidstudio', 'Android Studio Gemini', c => androidStudioDirs(c), [], ['android-studio']);
manual('visualstudio', 'Visual Studio', c => [h(c, '.mcp.json'), ...(c.platform === 'win32' ? [pjoin('win32', c.env.LOCALAPPDATA || h(c, 'AppData', 'Local'), 'Microsoft', 'VisualStudio')] : [])], [], ['visual-studio', 'vs', 'vs2022']);
manual('qoder', 'Qoder', c => [h(c, '.qoder')], ['qoder']);
manual('codebuddy', 'CodeBuddy / CodeBuddy Code', c => [h(c, '.codebuddy')], ['codebuddy'], ['codebuddy-code']);
manual('grok', 'Grok Build', c => [h(c, '.grok')], ['grok'], ['grok-build']);
manual('vibe', 'Mistral Vibe', c => [h(c, '.vibe')], ['vibe'], ['mistral-vibe']);
manual('tabnine', 'Tabnine', c => [h(c, '.tabnine'), pjoin(c.platform, xdgConfig(c), 'Tabnine'), vscodeGlobal(c, 'tabnine.tabnine-vscode')], [], ['tabnine-vscode'], c => hasDirPrefix(vsExtensions(c), 'tabnine.tabnine') && 'VS Code extension storage');
manual('amazonq', 'Amazon Q Developer', c => [h(c, '.aws', 'amazonq'), pjoin(c.platform, xdgConfig(c), 'amazon-q')], ['amazonq', 'q'], ['amazon-q']);
manual('gitlab', 'GitLab Duo CLI', c => [h(c, '.gitlab'), pjoin(c.platform, xdgConfig(c), 'glab-cli')], ['glab'], ['gitlab-duo', 'duo']);
manual('rovo', 'Rovo Dev CLI', c => [h(c, '.atlassian'), h(c, '.rovo'), pjoin(c.platform, xdgConfig(c), 'atlassian'), pjoin(c.platform, xdgConfig(c), 'rovo')], ['rovo'], ['rovo-dev', 'atlassian']);
manual('devin', 'Devin CLI / Local', c => [h(c, '.devin')], ['devin'], ['devin-cli']);
manual('openhands', 'OpenHands', c => [h(c, '.openhands')], ['openhands'], ['open-hands']);
manual('pi', 'Pi / Oh My Pi', c => [h(c, '.pi')], ['pi', 'omp'], ['oh-my-pi', 'omp']);
manual('pochi', 'Pochi', c => [h(c, '.pochi')], ['pochi']);
manual('minimax', 'MiniMax Code', c => [h(c, '.minimax'), h(c, '.minimax-code'), pjoin(c.platform, xdgConfig(c), 'minimax'), pjoin('win32', c.env.APPDATA || h(c, 'AppData', 'Roaming'), 'MiniMax')], ['minimax'], ['minimax-code']);
manual('bob', 'IBM Bob Shell / IDE', c => [h(c, '.bob'), h(c, '.ibm-bob'), pjoin(c.platform, xdgConfig(c), 'bob'), pjoin('win32', c.env.APPDATA || h(c, 'AppData', 'Roaming'), 'IBM Bob'), pjoin('win32', c.env.APPDATA || h(c, 'AppData', 'Roaming'), 'Bob')], ['bob'], ['ibm-bob', 'bob-shell', 'ibm-bob-ide']);
manual('cody', 'Sourcegraph Cody', c => [h(c, '.cody'), vscodeGlobal(c, 'sourcegraph.cody-ai')], [], ['sourcegraph-cody'], c => hasDirPrefix(vsExtensions(c), 'sourcegraph.cody-ai') && 'VS Code extension storage');
manual('comate', 'Baidu Comate', c => [h(c, '.comate'), vscodeGlobal(c, 'baidu.comate')], [], ['baidu-comate'], c => hasDirPrefix(vsExtensions(c), 'baidu.comate') && 'VS Code extension storage');
manual('lingma', 'Qwen Lingma', c => [h(c, '.lingma'), vscodeGlobal(c, 'alibaba-cloud.tongyi-lingma')], [], ['qwen-lingma', 'tongyi-lingma'], c => (hasDirPrefix(vsExtensions(c), 'alibaba-cloud.tongyi-lingma') || hasDirPrefix(vsExtensions(c), 'alibaba-cloud.lingma')) && 'VS Code extension storage');

// ----------------------------------------------------------------- Tier 3
add({
  id: 'aider', label: 'Aider', tier: 3, adapter: 'aider',
  capabilities: { model: 'none', agent: 'none' },
  configFiles: c => [h(c, '.aider', 'SHADOW.md')],
  detectPaths: c => [h(c, '.aider'), h(c, '.aider.conf.yml')], commands: ['aider'],
});

export const HARNESSES = defs;
export const WAKE_CAPABILITIES = {
  claude: { model: 'session', agent: 'session' },
  codex: { model: 'session', agent: 'session' },
  agy: { model: 'session', agent: 'session' },
  opencode: { model: 'cli', agent: 'cli' },
};
export function capabilitiesFor(app) {
  const hit = WAKE_CAPABILITIES[app];
  if (hit) return hit;
  const def = byId(app);
  return def ? def.capabilities : { model: 'none', agent: 'none' };
}

// What Shadow can actually do with a harness, not just what its config format
// allows. full-control means wake + a brand-new session + per-message model
// selection; two-way-messaging means mail can arrive and be answered but at
// least one of those controls is missing; instructions-only means the vendor
// has no native MCP surface Shadow can drive.
export const CAPABILITY_LEVELS = ['full-control', 'two-way-messaging', 'instructions-only'];
export function capabilityLevelFor(def, c, det = detectHarness(def, c)) {
  const mcp = Boolean(def && def.adapter !== 'manual' && def.adapter !== 'aider');
  const cli = Boolean(def && (def.commands || []).some(cmd => findOnPath(cmd, { platform: c.platform, env: c.env })));
  const opencode = def?.id === 'opencode';
  const wake = mcp && (opencode ? cli : ['claude', 'codex', 'agy'].includes(def.id));
  const newSession = mcp && opencode && cli;
  const modelSelect = mcp && def.capabilities.model === 'cli' && cli;
  const missing = [];
  if (!wake) missing.push('wake');
  if (!newSession) missing.push('new session');
  if (!modelSelect) missing.push('model select');
  let level = 'instructions-only';
  if (mcp) level = wake && newSession && modelSelect ? 'full-control' : 'two-way-messaging';
  let reason;
  if (!mcp) reason = 'no native MCP adapter: Shadow can install instructions only';
  else if (opencode && !cli) reason = 'OpenCode CLI not found on PATH: wake, new session and model select are unavailable';
  else if (missing.length) reason = `cannot ${missing.join(', ')}`;
  else reason = 'wake, new session and model select are available';
  return { level, wake, new_session: newSession, model_select: modelSelect, cli, mcp, missing, reason, detected: det.present };
}
const ALIASES = new Map();
for (const def of HARNESSES) {
  ALIASES.set(def.id, def);
  for (const a of def.aliases || []) ALIASES.set(a, def);
}
export const byId = id => ALIASES.get(String(id || '').toLowerCase()) || null;

export function harnessPaths(id, options = {}) {
  const def = byId(id);
  if (!def) throw new Error(`Unknown harness: ${id}`);
  const c = makeContext(options);
  return {
    id: def.id, label: def.label, tier: def.tier, adapter: def.adapter,
    configFiles: def.configFiles ? def.configFiles(c) : [],
    detectPaths: def.detectPaths ? def.detectPaths(c) : [],
    commands: def.commands || [],
  };
}

export function detectHarness(def, c) {
  const reasons = [];
  for (const p of def.detectPaths ? def.detectPaths(c) : []) {
    if (p && fs.existsSync(p)) { reasons.push(p); break; }
  }
  if (def.extraDetect) {
    try { const r = def.extraDetect(c); if (r) reasons.push(typeof r === 'string' ? r : 'extension storage'); } catch { /* ignore */ }
  }
  if (!reasons.length) {
    for (const cmd of def.commands || []) {
      const found = findOnPath(cmd, { platform: c.platform, env: c.env });
      if (found) { reasons.push(`PATH ${cmd}`); break; }
    }
  }
  return { present: reasons.length > 0, reasons };
}

export function detectAll(c) {
  return HARNESSES.map(def => ({ def, ...detectHarness(def, c) }));
}

// Choose which candidate config file to use for a harness (first existing file,
// then an existing parent directory, then the first default).
export function chooseConfigFile(def, c) {
  const files = def.configFiles ? def.configFiles(c) : [];
  if (files.length <= 1) return files[0] || null;
  let best = files[0], bestScore = 99;
  for (const f of files) {
    let score = 3;
    if (fs.existsSync(f)) score = 0;
    else {
      try { if (fs.statSync(path.dirname(f)).isDirectory()) score = 1; } catch { /* none */ }
      if (score === 3) { try { if (fs.statSync(path.dirname(path.dirname(f))).isDirectory()) score = 2; } catch { /* none */ } }
    }
    if (score < bestScore) { bestScore = score; best = f; }
  }
  return best;
}

export function displayPath(p, c) {
  if (!p) return '';
  const home = c.home.replace(/[\\/]+$/, '');
  const norm = s => s.replace(/\\/g, '/');
  const pn = norm(p), hn = norm(home);
  if (c.platform === 'win32' ? pn.toLowerCase().startsWith(hn.toLowerCase() + '/') : pn.startsWith(hn + '/')) return `~/${pn.slice(hn.length + 1)}`;
  if ((c.platform === 'win32' ? pn.toLowerCase() : pn) === (c.platform === 'win32' ? hn.toLowerCase() : hn)) return '~';
  return p;
}

// ---------------------------------------------------------------------------
// Plans, atomic writes and shared checks

export class ConfigError extends Error {
  constructor(message, file = '') {
    super(message);
    this.name = 'ConfigError';
    this.file = file;
  }
}

const readText = file => {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`cannot read ${file}: ${e.message}`);
  }
};
const normCmdPath = (c, p) => { const s = String(p ?? '').replace(/\\/g, '/'); return c.platform === 'win32' ? s.toLowerCase() : s; };
export const samePathValue = (c, a, b) => Boolean(a && b && normCmdPath(c, a) === normCmdPath(c, b));

function newPlan(def) {
  return { harness: def.id, label: def.label, adapter: def.adapter, changes: [], notes: [], warnings: [] };
}
function addWrite(plan, c, file, content, { key = null, reason = null, own = false } = {}) {
  let cur = null;
  try { cur = readText(file); } catch { /* reported on apply */ }
  if (cur === content) return false;
  const backup = !own && cur !== null && !fs.existsSync(`${file}.bak-shadow`);
  plan.changes.push({ kind: 'write', path: file, content, key, reason, own, backup });
  return true;
}
function addLink(plan, c, linkPath, target, reason = 'skill link') {
  let st = null;
  try { st = fs.lstatSync(linkPath); } catch { /* none */ }
  if (st && !st.isSymbolicLink()) throw new Error(`${displayPath(linkPath, c)} exists and is not a link; move it away first.`);
  if (st) {
    let cur = null;
    try { cur = fs.realpathSync(linkPath); } catch { try { cur = fs.readlinkSync(linkPath); } catch { /* broken */ } }
    if (samePath(cur, target, c.platform)) return false;
  }
  plan.changes.push({ kind: 'link', path: linkPath, target, replace: Boolean(st), reason });
  return true;
}
function addUnlinkOwn(plan, c, linkPath, target, reason = 'skill link') {
  let st = null;
  try { st = fs.lstatSync(linkPath); } catch { return false; }
  if (!st.isSymbolicLink()) return false;
  let cur = null;
  try { cur = fs.realpathSync(linkPath); } catch { try { cur = fs.readlinkSync(linkPath); } catch { /* broken */ } }
  if (target && !samePath(cur, target, c.platform)) return false;
  plan.changes.push({ kind: 'unlink', path: linkPath, reason });
  return true;
}
function addUnlinkIfLink(plan, c, linkPath, reason = 'legacy skill link') {
  let st = null;
  try { st = fs.lstatSync(linkPath); } catch { return false; }
  if (!st.isSymbolicLink()) return false;
  plan.changes.push({ kind: 'unlink', path: linkPath, reason });
  return true;
}
function addRemove(plan, c, p, reason, { recursive = false } = {}) {
  let st = null;
  try { st = fs.lstatSync(p); } catch { return false; }
  if (!st) return false;
  if (recursive && !st.isDirectory() && !st.isSymbolicLink()) { /* still remove file */ }
  if (!recursive && st.isDirectory()) return false;
  plan.changes.push({ kind: 'remove', path: p, recursive, reason });
  return true;
}
function addRmdir(plan, c, p, reason) {
  let st = null;
  try { st = fs.statSync(p); } catch { return false; }
  if (!st.isDirectory()) return false;
  plan.changes.push({ kind: 'rmdir', path: p, reason });
  return true;
}

function backupOnce(file) {
  const bak = `${file}.bak-shadow`;
  if (fs.existsSync(bak) || !fs.existsSync(file)) return;
  fs.copyFileSync(file, bak);
}
function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let mode = null;
  try { mode = fs.statSync(file).mode & 0o777; } catch { /* new file */ }
  const tmp = `${file}.shadow-tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  let fd;
  try {
    fd = fs.openSync(tmp, 'w', mode ?? 0o644);
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    if (mode !== null && process.platform !== 'win32') { try { fs.chmodSync(tmp, mode); } catch { /* best effort */ } }
    fs.renameSync(tmp, file);
  } catch (e) {
    try { if (fd !== undefined) fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}

export function applyPlan(plan, c) {
  let applied = 0;
  for (const ch of plan.changes) {
    if (ch.kind === 'write') {
      let cur = null;
      try { cur = readText(ch.path); } catch { /* rewrite attempted */ }
      if (cur === ch.content) continue;
      if (!ch.own) backupOnce(ch.path);
      atomicWrite(ch.path, ch.content);
      applied++;
    } else if (ch.kind === 'link') {
      fs.mkdirSync(path.dirname(ch.path), { recursive: true });
      let st = null;
      try { st = fs.lstatSync(ch.path); } catch { /* none */ }
      if (st) {
        if (!st.isSymbolicLink()) throw new Error(`${displayPath(ch.path, c)} exists and is not a link; move it away first.`);
        fs.unlinkSync(ch.path);
      }
      fs.symlinkSync(ch.target, ch.path, symlinkType(c.platform));
      applied++;
    } else if (ch.kind === 'unlink') {
      try { if (fs.lstatSync(ch.path).isSymbolicLink()) { fs.unlinkSync(ch.path); applied++; } } catch { /* already gone */ }
    } else if (ch.kind === 'remove') {
      try { fs.rmSync(ch.path, { force: true, recursive: Boolean(ch.recursive) }); applied++; } catch { /* ignore */ }
    } else if (ch.kind === 'rmdir') {
      try { fs.rmdirSync(ch.path); applied++; } catch { /* not empty or gone */ }
    }
  }
  return applied;
}

export function describePlanChanges(plan, c) {
  const lines = [];
  for (const ch of plan.changes) {
    if (ch.kind === 'write') {
      if (ch.backup) lines.push(`backup ${displayPath(ch.path, c)} -> ${displayPath(`${ch.path}.bak-shadow`, c)}`);
      lines.push(`write ${displayPath(ch.path, c)}${ch.key ? ` (${ch.key})` : ''}${ch.reason ? ` — ${ch.reason}` : ''}`);
    } else if (ch.kind === 'link') lines.push(`link ${displayPath(ch.path, c)} -> ${displayPath(ch.target, c)}`);
    else if (ch.kind === 'unlink') lines.push(`unlink ${displayPath(ch.path, c)}`);
    else if (ch.kind === 'remove') lines.push(`remove ${displayPath(ch.path, c)}`);
    else if (ch.kind === 'rmdir') lines.push(`rmdir ${displayPath(ch.path, c)}`);
  }
  return lines;
}

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function mutateJsonFile(plan, c, file, mutate, { create = true, fallback = '{}\n', key = null, reason = null } = {}) {
  const cur = readText(file);
  if (cur === null && !create) return false;
  let parsed;
  try { parsed = parseJsonc(cur === null ? fallback : cur, file); } catch (e) { throw new ConfigError(e.message, file); }
  if (parsed.node.type !== 'object') throw new ConfigError(`${file}: config root must be a JSON object`, file);
  const data = parsed.value;
  mutate(data);
  const next = stringifyStyled(data, cur === null ? '' : cur);
  if (cur === next) return false;
  addWrite(plan, c, file, next, { key, reason });
  return true;
}

// ---------------------------------------------------------------------------
// Tier 2 JSON / JSONC adapters

function mcpBaseEntry(def, c, shape) {
  const app = def.id;
  if (shape === 'zed') return { source: 'custom', command: { path: c.node, args: [c.mcp], env: { SHADOW_APP: app } } };
  if (shape === 'opencode-local') return { type: 'local', command: [c.node, c.mcp], environment: { SHADOW_APP: app } };
  if (shape === 'stdio') return { type: 'stdio', command: c.node, args: [c.mcp], env: { SHADOW_APP: app } };
  if (shape === 'copilot') return { type: 'local', command: c.node, args: [c.mcp], env: { SHADOW_APP: app } };
  if (shape === 'crush') return { type: 'stdio', command: c.node, args: [c.mcp], env: { SHADOW_APP: app } };
  return { command: c.node, args: [c.mcp], env: { SHADOW_APP: app } };
}

function mergeEntry(def, c, shape, existing) {
  const base = mcpBaseEntry(def, c, shape);
  if (!isPlainObject(existing)) return base;
  if (shape === 'zed') {
    const oldCmd = isPlainObject(existing.command) ? existing.command : {};
    return {
      ...existing, ...base,
      command: { ...oldCmd, ...base.command, env: { ...(isPlainObject(oldCmd.env) ? oldCmd.env : {}), ...base.command.env } },
    };
  }
  if (shape === 'opencode-local') {
    return {
      ...existing, ...base,
      environment: { ...(isPlainObject(existing.environment) ? existing.environment : {}), ...base.environment },
    };
  }
  return { ...existing, ...base, env: { ...(isPlainObject(existing.env) ? existing.env : {}), ...base.env } };
}

function entryMatches(def, c, shape, actual) {
  if (!isPlainObject(actual)) return false;
  const appOk = shape === 'zed' ? actual.command?.env?.SHADOW_APP === def.id : shape === 'opencode-local' ? actual.environment?.SHADOW_APP === def.id : actual.env?.SHADOW_APP === def.id;
  if (!appOk) return false;
  if (shape === 'zed') {
    const cmd = actual.command;
    return actual.source === 'custom' && isPlainObject(cmd) && samePathValue(c, cmd.path, c.node)
      && Array.isArray(cmd.args) && samePathValue(c, cmd.args[0], c.mcp);
  }
  if (shape === 'opencode-local') {
    return actual.type === 'local' && Array.isArray(actual.command)
      && samePathValue(c, actual.command[0], c.node) && samePathValue(c, actual.command[1], c.mcp);
  }
  if ((shape === 'stdio' || shape === 'crush') && actual.type !== 'stdio') return false;
  if (shape === 'copilot' && actual.type !== 'local') return false;
  return samePathValue(c, actual.command, c.node) && Array.isArray(actual.args) && samePathValue(c, actual.args[0], c.mcp);
}

function planJsonInstall(def, c) {
  const plan = newPlan(def);
  const file = chooseConfigFile(def, c);
  const cur = readText(file);
  let parsed = { value: {}, node: { type: 'object' } };
  if (cur !== null) {
    try { parsed = parseJsonc(cur, file); } catch (e) { throw new ConfigError(e.message, file); }
    if (parsed.node.type !== 'object') throw new ConfigError(`${file}: config root must be a JSON object`, file);
    const container = getPathValue(parsed.value, def.container);
    if (container !== undefined && !isPlainObject(container)) throw new ConfigError(`${file}: ${def.container.join('.')} must be an object`, file);
  }
  const existing = getPathValue(parsed.value, [...def.container, 'shadow']);
  const desired = mergeEntry(def, c, def.shape, existing);
  let next;
  try { next = setJsoncPath(cur === null ? '{}\n' : cur, [...def.container, 'shadow'], desired, file); }
  catch (e) { throw new ConfigError(e.message, file); }
  if (next.changed) addWrite(plan, c, file, next.text, { key: [...def.container, 'shadow'].join('.'), reason: `configure ${def.label} MCP server` });
  return plan;
}

function planJsonUninstall(def, c) {
  const plan = newPlan(def);
  const file = chooseConfigFile(def, c);
  const cur = readText(file);
  if (cur === null) return plan;
  let parsed;
  try { parsed = parseJsonc(cur, file); } catch (e) { throw new ConfigError(e.message, file); }
  if (parsed.node.type !== 'object') throw new ConfigError(`${file}: config root must be a JSON object`, file);
  let next;
  try { next = deleteJsoncPath(cur, [...def.container, 'shadow'], file); }
  catch (e) { throw new ConfigError(e.message, file); }
  if (next.changed) addWrite(plan, c, file, next.text, { key: [...def.container, 'shadow'].join('.'), reason: `remove shadow MCP server` });
  return plan;
}

function checkJsonHarness(def, c) {
  const file = chooseConfigFile(def, c);
  const keyPath = [...def.container, 'shadow'].join('.');
  const name = `MCP server in ${displayPath(file, c)} (${keyPath})`;
  const fix = `run shadow install ${def.id}`;
  const cur = readText(file);
  if (cur === null) return { items: [{ label: name, ok: false, fix }] };
  let parsed;
  try { parsed = parseJsonc(cur, file); }
  catch (e) { return { items: [{ label: name, ok: false, fix: `repair invalid JSON in ${displayPath(file, c)} (${e.message}), then run shadow install ${def.id}` }] }; }
  const actual = getPathValue(parsed.value, [...def.container, 'shadow']);
  const ok = entryMatches(def, c, def.shape, actual);
  return { items: [{ label: name, ok, fix: ok ? '' : (actual === undefined ? fix : `the "${keyPath}" entry points elsewhere or is incomplete; ${fix}`) }] };
}

// ---------------------------------------------------------------------------
// Continue (own mcpServers/shadow.json), Goose (YAML block), Aider (instructions)

function continueServer(def, c, existing) {
  const base = { name: 'shadow', command: c.node, args: [c.mcp], env: { SHADOW_APP: 'continue' } };
  if (!isPlainObject(existing)) return base;
  return { ...existing, ...base, env: { ...(isPlainObject(existing.env) ? existing.env : {}), ...base.env } };
}
function continueEntryMatches(c, entry) {
  return isPlainObject(entry) && entry.name === 'shadow' && samePathValue(c, entry.command, c.node)
    && Array.isArray(entry.args) && samePathValue(c, entry.args[0], c.mcp)
    && entry.env?.SHADOW_APP === 'continue';
}
function isOwnContinueFile(data) {
  if (!isPlainObject(data)) return false;
  const keys = Object.keys(data).sort().join(',');
  return data.name === 'Shadow' && data.version === '0.0.1' && data.schema === 'v1'
    && (keys === 'mcpServers,name,schema,version' || keys === 'mcpServers,name,schema,version'.split(',').sort().join(','));
}
function planContinueInstall(def, c) {
  const plan = newPlan(def);
  const file = chooseConfigFile(def, c);
  const cur = readText(file);
  let data;
  if (cur === null) {
    data = { name: 'Shadow', version: '0.0.1', schema: 'v1', mcpServers: [] };
  } else {
    let parsed;
    try { parsed = parseJsonc(cur, file); } catch (e) { throw new ConfigError(e.message, file); }
    if (!isPlainObject(parsed.value)) throw new ConfigError(`${file}: config root must be a JSON object`, file);
    data = parsed.value;
    if (data.mcpServers !== undefined && !Array.isArray(data.mcpServers)) throw new ConfigError(`${file}: mcpServers must be an array`, file);
  }
  const list = Array.isArray(data.mcpServers) ? data.mcpServers : [];
  const existing = list.find(e => isPlainObject(e) && e.name === 'shadow');
  const merged = continueServer(def, c, existing);
  const nextList = [];
  let replaced = false;
  for (const e of list) {
    if (isPlainObject(e) && e.name === 'shadow') { if (!replaced) { nextList.push(merged); replaced = true; } continue; }
    nextList.push(e);
  }
  if (!replaced) nextList.push(merged);
  data.mcpServers = nextList;
  if (cur === null && !data.name) data.name = 'Shadow';
  const text = stringifyStyled(data, cur === null ? '' : cur);
  if (text !== cur) addWrite(plan, c, file, text, { key: 'mcpServers[name=shadow]', reason: 'configure Continue MCP server' });
  return plan;
}
function planContinueUninstall(def, c) {
  const plan = newPlan(def);
  const file = chooseConfigFile(def, c);
  const cur = readText(file);
  if (cur === null) return plan;
  let parsed;
  try { parsed = parseJsonc(cur, file); } catch (e) { throw new ConfigError(e.message, file); }
  if (!isPlainObject(parsed.value)) throw new ConfigError(`${file}: config root must be a JSON object`, file);
  const data = parsed.value;
  const list = Array.isArray(data.mcpServers) ? data.mcpServers : [];
  const next = list.filter(e => !(isPlainObject(e) && (e.name === 'shadow' || e.name === 'ui_nexus_agent' || e.name === 'ui_shadow_agent')));
  if (next.length === list.length) return plan;
  const own = isOwnContinueFile(data);
  if (own && next.length === 0) {
    addRemove(plan, c, file, 'remove generated Continue config');
    return plan;
  }
  data.mcpServers = next;
  const text = stringifyStyled(data, cur);
  if (text !== cur) addWrite(plan, c, file, text, { key: 'mcpServers[name=shadow]', reason: 'remove shadow MCP server' });
  return plan;
}
function checkContinueHarness(def, c) {
  const file = chooseConfigFile(def, c);
  const label = `MCP server in ${displayPath(file, c)} (mcpServers[name=shadow])`;
  const fix = `run shadow install continue`;
  const cur = readText(file);
  if (cur === null) return { items: [{ label, ok: false, fix }] };
  let parsed;
  try { parsed = parseJsonc(cur, file); } catch (e) { return { items: [{ label, ok: false, fix: `repair invalid JSON in ${displayPath(file, c)} (${e.message}), then ${fix}` }] }; }
  const list = isPlainObject(parsed.value) && Array.isArray(parsed.value.mcpServers) ? parsed.value.mcpServers : [];
  const entry = list.find(e => isPlainObject(e) && e.name === 'shadow');
  const ok = continueEntryMatches(c, entry);
  return { items: [{ label, ok, fix: ok ? '' : fix }] };
}

const GOOSE_BEGIN = '# BEGIN SHADOW';
const GOOSE_END = '# END SHADOW';
const eolOf = text => (text.includes('\r\n') ? '\r\n' : '\n');
function gooseBlock(indent, c, eol, withExtensions = false) {
  const q = v => JSON.stringify(String(v));
  const lines = [];
  if (withExtensions) lines.push('extensions:');
  lines.push(
    `${indent}shadow:`,
    `${indent}  enabled: true`,
    `${indent}  name: shadow`,
    `${indent}  type: stdio`,
    `${indent}  cmd: ${q(c.node)}`,
    `${indent}  args:`,
    `${indent}    - ${q(c.mcp)}`,
    `${indent}  envs:`,
    `${indent}    SHADOW_APP: goose`,
    `${indent}  timeout: 300`,
  );
  return lines.join(eol);
}
function gooseMarkerBlock(indent, c, eol, withExtensions = false) {
  const b = `${indent}${GOOSE_BEGIN}`;
  const e = `${indent}${GOOSE_END}`;
  if (withExtensions) return `${b}${eol}${gooseBlock('', c, eol, true)}${eol}${e}`;
  return `${b}${eol}${gooseBlock(indent, c, eol)}${eol}${e}`;
}
function findMarkerBlock(text, begin, end) {
  const escapedB = begin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedE = end.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^[ \\t]*${escapedB}[^\\r\\n]*(?:\\r?\\n[\\s\\S]*?)?^[ \\t]*${escapedE}[^\\r\\n]*(?:\\r?\\n)?`, 'm');
  const m = re.exec(text);
  return m ? { start: m.index, end: m.index + m[0].length, text: m[0] } : null;
}
function gooseDesiredText(cur, c) {
  const eol = eolOf(cur || '');
  const existing = findMarkerBlock(cur, GOOSE_BEGIN, GOOSE_END);
  if (existing) {
    const withExt = /^\s*extensions:/m.test(existing.text);
    const indentMatch = existing.text.match(/^([ \t]*)# BEGIN SHADOW/m);
    const indent = indentMatch ? indentMatch[1] : '';
    const block = gooseMarkerBlock(withExt ? '' : indent, c, eol, withExt) + eol;
    const out = cur.slice(0, existing.start) + block + cur.slice(existing.end);
    return out;
  }
  if (!cur || !cur.trim()) return gooseMarkerBlock('', c, eol, true) + eol;
  const lines = cur.split(/\r?\n/);
  const extIdx = lines.findIndex(l => /^[ \t]*extensions[ \t]*:(?:[ \t]*(?:#.*)?)?$/.test(l) || /^[ \t]*extensions[ \t]*:[ \t]*\{\}[ \t]*$/.test(l));
  if (extIdx >= 0) {
    const line = lines[extIdx];
    const emptyMap = /^[ \t]*extensions[ \t]*:[ \t]*\{\}[ \t]*$/.test(line);
    if (emptyMap) {
      const baseIndent = (line.match(/^[ \t]*/) || [''])[0];
      const child = baseIndent + '  ';
      const block = baseIndent + 'extensions:' + eol + gooseMarkerBlock(child, c, eol) + eol;
      return cur.slice(0, cur.indexOf(line)) + block + cur.slice(cur.indexOf(line) + line.length + (cur.includes(line + eol) ? eol.length : 0));
    }
    let end = extIdx + 1;
    let childIndent = null;
    while (end < lines.length) {
      const l = lines[end];
      if (/^\S/.test(l) && !l.trim().startsWith('#')) break;
      const m = l.match(/^([ \t]+)\S/);
      if (m && !l.trim().startsWith('#') && childIndent === null) childIndent = m[1];
      end++;
    }
    const indent = childIndent || '  ';
    let insertLine = end;
    while (insertLine > extIdx + 1 && lines[insertLine - 1].trim() === '') insertLine--;
    const blockLines = gooseMarkerBlock(indent, c, eol).split(eol);
    lines.splice(insertLine, 0, ...blockLines);
    let out = lines.join(eol);
    if (!/\r?\n$/.test(cur)) out = out.replace(/\r?\n$/, '');
    else if (!/\r?\n$/.test(out)) out += eol;
    return out;
  }
  const prefix = /\r?\n$/.test(cur) ? cur : cur + eol;
  return prefix + gooseMarkerBlock('', c, eol, true) + eol;
}
function planGooseInstall(def, c) {
  const plan = newPlan(def);
  const file = chooseConfigFile(def, c);
  const cur = readText(file);
  const next = gooseDesiredText(cur, c);
  if (next !== cur) addWrite(plan, c, file, next, { key: 'extensions.shadow', reason: 'configure Goose MCP server' });
  return plan;
}
function planGooseUninstall(def, c) {
  const plan = newPlan(def);
  const file = chooseConfigFile(def, c);
  const cur = readText(file);
  if (cur === null) return plan;
  const block = findMarkerBlock(cur, GOOSE_BEGIN, GOOSE_END);
  if (!block) return plan;
  const rest = (cur.slice(0, block.start) + cur.slice(block.end)).replace(/\s+$/, '');
  if (!rest) { addRemove(plan, c, file, 'remove generated Goose config'); return plan; }
  addWrite(plan, c, file, rest + eolOf(cur), { key: 'extensions.shadow', reason: 'remove shadow MCP server' });
  return plan;
}
function checkGooseHarness(def, c) {
  const file = chooseConfigFile(def, c);
  const label = `MCP server in ${displayPath(file, c)} (extensions.shadow)`;
  const fix = `run shadow install goose`;
  const cur = readText(file);
  if (cur === null) return { items: [{ label, ok: false, fix }] };
  const block = findMarkerBlock(cur, GOOSE_BEGIN, GOOSE_END);
  const ok = Boolean(block && block.text.includes(JSON.stringify(String(c.mcp))) && block.text.includes(JSON.stringify(String(c.node))));
  return { items: [{ label, ok, fix: ok ? '' : fix }] };
}

const AIDER_BEGIN = '<!-- BEGIN SHADOW -->';
const AIDER_END = '<!-- END SHADOW -->';
function aiderBlock(c) {
  const q = shellQuote(c.cli, c.platform);
  return [
    AIDER_BEGIN,
    '# ShadowMeshBridge instructions for Aider',
    '',
    'Aider has no native MCP support. Live Shadow tools (`shadow_send`, `shadow_reply`, `shadow_inbox`, `shadow_status`, `shadow_find`, `shadow_history`) are unavailable in Aider until Aider supports MCP or a wrapper is added.',
    'Use the Shadow CLI from a terminal instead:',
    '',
    '```bash',
    `node ${q} inbox --me "Aider" --peek`,
    `node ${q} send --me "Aider" --to "<chat title>" --body "..."`,
    `node ${q} reply --ref <ref> --body "..."`,
    `node ${q} find`,
    '```',
    '',
    'Read `SKILL.md` in the ShadowMeshBridge repository for the full protocol and loop-guard rules.',
    AIDER_END,
  ].join('\n');
}
function aiderDesiredText(cur, c) {
  const block = aiderBlock(c);
  if (!cur || !cur.trim()) return block + '\n';
  const existing = findMarkerBlock(cur, AIDER_BEGIN, AIDER_END);
  if (existing) {
    const out = cur.slice(0, existing.start) + block + (existing.text.endsWith('\n') ? '\n' : '') + cur.slice(existing.end);
    return out;
  }
  const eol = eolOf(cur);
  return cur + (/\r?\n$/.test(cur) ? eol : eol + eol) + block.replace(/\n/g, eol) + eol;
}
function planAiderInstall(def, c) {
  const plan = newPlan(def);
  const file = chooseConfigFile(def, c);
  const cur = readText(file);
  const next = aiderDesiredText(cur, c);
  if (next !== cur) addWrite(plan, c, file, next, { key: 'SHADOW.md', reason: 'install Aider instructions', own: true });
  return plan;
}
function planAiderUninstall(def, c) {
  const plan = newPlan(def);
  const file = chooseConfigFile(def, c);
  const cur = readText(file);
  if (cur === null) return plan;
  const block = findMarkerBlock(cur, AIDER_BEGIN, AIDER_END);
  if (!block) return plan;
  const rest = (cur.slice(0, block.start) + cur.slice(block.end)).replace(/\s+$/, '');
  if (!rest) {
    addRemove(plan, c, file, 'remove generated Aider instructions');
    let dir = path.dirname(file);
    try { const names = fs.readdirSync(dir); if (!names.length) addRmdir(plan, c, dir, 'remove empty Aider folder'); } catch { /* ignore */ }
  } else {
    addWrite(plan, c, file, rest + eolOf(cur), { key: 'SHADOW.md', reason: 'remove Aider Shadow instructions' });
  }
  return plan;
}
function checkAiderHarness(def, c) {
  const file = chooseConfigFile(def, c);
  const label = `Instructions in ${displayPath(file, c)}`;
  const fix = `run shadow install aider`;
  const cur = readText(file);
  const ok = Boolean(cur && cur.includes(AIDER_BEGIN) && cur.includes(c.cli));
  return {
    items: [{ label, ok, fix: ok ? '' : fix }],
    notes: [{ label: 'No native MCP: live Shadow tools are unavailable in Aider until Aider supports MCP or a wrapper is added', fix: '' }],
  };
}

// ---------------------------------------------------------------------------
// Tier 1 adapters (Claude Code, Codex, Antigravity, OpenCode)

const SHADOW_NAME = 'shadow';
const LEGACY_NAME = 'ui_nexus_agent';
const LEGACY_SKILL = 'ui-nexus-agent';
const SIDECAR = 'shadow';
const BEGIN = '# BEGIN SHADOW';
const END = '# END SHADOW';
const LEGACY_BEGIN = '# BEGIN UI_NEXUS_AGENT';
const LEGACY_END = '# END UI_NEXUS_AGENT';
const CODEX_EVENTS = [['UserPromptSubmit', 'user_prompt_submit'], ['PostToolUse', 'post_tool_use'], ['Stop', 'stop'], ['Interrupt', 'interrupt']];

function readParsed(file) {
  const cur = readText(file);
  if (cur === null) return { exists: false, cur: null, value: null };
  try { const p = parseJsonc(cur, file); return { exists: true, cur, value: p.value, node: p.node }; }
  catch (e) { return { exists: true, cur, error: e, value: null }; }
}
function parseObjectForEdit(file, fallback = '{}\n') {
  const cur = readText(file);
  let parsed;
  try { parsed = parseJsonc(cur === null ? fallback : cur, file); } catch (e) { throw new ConfigError(e.message, file); }
  if (parsed.node.type !== 'object') throw new ConfigError(`${file}: config root must be a JSON object`, file);
  return { cur, data: parsed.value };
}
function simpleEntryMatches(c, entry, app, typeRequired = null) {
  if (!isPlainObject(entry)) return false;
  if (typeRequired !== null && entry.type !== typeRequired) return false;
  return samePathValue(c, entry.command, c.node) && Array.isArray(entry.args)
    && samePathValue(c, entry.args[0], c.mcp) && entry.env?.SHADOW_APP === app;
}
function skillLinkOk(c, dir) {
  try { return samePath(fs.realpathSync(pjoin(c.platform, dir, SHADOW_NAME)), c.root, c.platform); } catch { return false; }
}
function planSkillLink(plan, c, dir) {
  addUnlinkIfLink(plan, c, pjoin(c.platform, dir, LEGACY_SKILL), 'legacy skill link');
  addLink(plan, c, pjoin(c.platform, dir, SHADOW_NAME), c.root, 'skill link');
}
function planSkillUnlink(plan, c, dir) {
  addUnlinkOwn(plan, c, pjoin(c.platform, dir, SHADOW_NAME), c.root, 'skill link');
  addUnlinkIfLink(plan, c, pjoin(c.platform, dir, LEGACY_SKILL), 'legacy skill link');
}
function normCmdText(c, cmd) {
  const s = String(cmd ?? '').replace(/\\/g, '/');
  return c.platform === 'win32' ? s.toLowerCase() : s;
}
function isCurrentHook(c, cmd) {
  if (typeof cmd !== 'string') return false;
  return normCmdText(c, cmd).includes(normCmdText(c, c.cli));
}
function isOurHook(c, cmd) {
  if (isCurrentHook(c, cmd)) return true;
  return /\/scripts\/nexus(?:-mcp)?\.mjs(?:['"\s]|$)/.test(normCmdText(c, cmd));
}
function hookNodeFor(c) {
  const onPath = findOnPath(c.platform === 'win32' ? 'node.exe' : 'node', { platform: c.platform, env: c.env });
  return onPath && samePath(onPath, c.node, c.platform) ? 'node' : shellQuote(c.node, c.platform);
}
const claudeHookCmd = c => `${hookNodeFor(c)} ${shellQuote(c.cli, c.platform)} claude-watch`;
const codexHookCmd = c => `${hookNodeFor(c)} ${shellQuote(c.cli, c.platform)} codex-hook`;

function hookList(c, list = [], cmd, extra, add) {
  const kept = (Array.isArray(list) ? list : [])
    .map(g => ({ ...g, hooks: (Array.isArray(g?.hooks) ? g.hooks : []).filter(h => !isOurHook(c, h?.command)) }))
    .filter(g => g.hooks.length);
  if (add) kept.push({ ...extra.group, hooks: [{ type: 'command', command: cmd, ...extra.hook }] });
  return kept;
}

// --- Claude Code
function claudeMcpEntry(c) { return { type: 'stdio', command: c.node, args: [c.mcp], env: { SHADOW_APP: 'claude' } }; }
function claudePaths(c) {
  return {
    json: h(c, '.claude.json'), settings: h(c, '.claude', 'settings.json'), skills: h(c, '.claude', 'skills'),
  };
}
function planClaudeInstall(def, c) {
  const plan = newPlan(def);
  const P = claudePaths(c);
  mutateJsonFile(plan, c, P.json, o => {
    if (o.mcpServers !== undefined && !isPlainObject(o.mcpServers)) throw new ConfigError(`${P.json}: mcpServers must be an object`, P.json);
    o.mcpServers = { ...(o.mcpServers || {}), [SHADOW_NAME]: claudeMcpEntry(c) };
    delete o.mcpServers[LEGACY_NAME];
  }, { key: `mcpServers.${SHADOW_NAME}`, reason: 'configure Claude Code MCP server' });
  mutateJsonFile(plan, c, P.settings, o => {
    if (o.hooks !== undefined && !isPlainObject(o.hooks)) throw new ConfigError(`${P.settings}: hooks must be an object`, P.settings);
    o.hooks ||= {};
    const hook = { asyncRewake: true, timeout: 86400, rewakeMessage: '[Shadow]', rewakeSummary: 'Shadow: new message' };
    for (const ev of ['SessionStart', 'Stop']) o.hooks[ev] = hookList(c, o.hooks[ev], claudeHookCmd(c), { group: {}, hook }, true);
  }, { key: 'hooks.SessionStart,hooks.Stop', reason: 'configure Claude Code wake hooks' });
  planSkillLink(plan, c, P.skills);
  return plan;
}
function planClaudeUninstall(def, c) {
  const plan = newPlan(def);
  const P = claudePaths(c);
  if (readText(P.json) !== null) mutateJsonFile(plan, c, P.json, o => {
    if (o.mcpServers && isPlainObject(o.mcpServers)) { delete o.mcpServers[SHADOW_NAME]; delete o.mcpServers[LEGACY_NAME]; }
  }, { create: false, key: `mcpServers.${SHADOW_NAME}`, reason: 'remove Claude Code MCP server' });
  if (readText(P.settings) !== null) mutateJsonFile(plan, c, P.settings, o => {
    if (!isPlainObject(o.hooks)) return;
    for (const ev of ['SessionStart', 'Stop']) if (o.hooks[ev]) {
      o.hooks[ev] = hookList(c, o.hooks[ev]);
      if (!o.hooks[ev].length) delete o.hooks[ev];
    }
  }, { create: false, key: 'hooks.SessionStart,hooks.Stop', reason: 'remove Claude Code wake hooks' });
  planSkillUnlink(plan, c, P.skills);
  return plan;
}
function checkClaude(def, c) {
  const P = claudePaths(c);
  const fix = 'run shadow install claude, then restart the app';
  const cj = readParsed(P.json), cs = readParsed(P.settings);
  const m = isPlainObject(cj.value?.mcpServers) ? cj.value.mcpServers[SHADOW_NAME] : null;
  const items = [
    { label: 'MCP server in ~/.claude.json', ok: !cj.error && simpleEntryMatches(c, m, 'claude', 'stdio'), fix },
    { label: 'SessionStart + Stop hooks (wake idle chats)',
      ok: !cs.error && ['SessionStart', 'Stop'].every(ev => (cs.value?.hooks?.[ev] || []).some(g => g?.hooks?.some(h => isCurrentHook(c, h.command) && h.asyncRewake))),
      fix },
    { label: 'skill link', ok: skillLinkOk(c, P.skills), fix },
  ];
  return { items };
}

// --- OpenCode
function opencodeConfigFile(c) { return pjoin(c.platform, ocPaths(c).config, 'opencode.json'); }
function planOpencodeInstall(def, c) {
  const plan = newPlan(def);
  const file = opencodeConfigFile(c);
  const cur = readText(file);
  let text = cur === null ? '{}\n' : cur;
  try {
    const parsed = parseJsonc(text, file);
    if (parsed.node.type !== 'object') throw new ConfigError(`${file}: config root must be a JSON object`, file);
    if (parsed.value.mcp !== undefined && !isPlainObject(parsed.value.mcp)) throw new ConfigError(`${file}: mcp must be an object`, file);
    if (parsed.value.mcp?.servers !== undefined && !isPlainObject(parsed.value.mcp.servers)) throw new ConfigError(`${file}: mcp.servers must be an object`, file);
    for (const p of [['mcp', SHADOW_NAME], ['mcp', LEGACY_NAME], ['mcp', 'servers', LEGACY_NAME]]) {
      const r = deleteJsoncPath(text, p, file);
      if (r.changed) text = r.text;
    }
    text = setJsoncPath(text, ['mcp', 'servers', SHADOW_NAME],
      { type: 'local', command: [c.node, c.mcp], environment: { SHADOW_APP: 'opencode' } }, file).text;
  } catch (e) {
    if (e instanceof ConfigError) throw e;
    throw new ConfigError(e.message, file);
  }
  if (text !== cur) addWrite(plan, c, file, text, { key: 'mcp.servers.shadow', reason: 'configure OpenCode MCP server' });
  planSkillLink(plan, c, ocPaths(c).skills);
  return plan;
}
function planOpencodeUninstall(def, c) {
  const plan = newPlan(def);
  const file = opencodeConfigFile(c);
  const cur = readText(file);
  if (cur !== null) {
    let text = cur;
    try {
      for (const p of [['mcp', SHADOW_NAME], ['mcp', LEGACY_NAME], ['mcp', 'servers', SHADOW_NAME], ['mcp', 'servers', LEGACY_NAME]]) {
        const r = deleteJsoncPath(text, p, file);
        if (r.changed) text = r.text;
      }
    } catch (e) { throw new ConfigError(e.message, file); }
    if (text !== cur) addWrite(plan, c, file, text, { key: 'mcp.servers.shadow', reason: 'remove OpenCode MCP server' });
  }
  planSkillUnlink(plan, c, ocPaths(c).skills);
  return plan;
}
function opencodeEntryOk(c, mcp, e) {
  return e?.type === 'local' && Array.isArray(e.command) && samePathValue(c, e.command[0], c.node)
    && samePathValue(c, e.command[1], c.mcp) && e.environment?.SHADOW_APP === 'opencode'
    && !mcp[SHADOW_NAME] && !mcp[LEGACY_NAME] && !mcp.servers?.[LEGACY_NAME];
}
function checkOpencode(def, c) {
  const file = opencodeConfigFile(c);
  const fix = 'run shadow install opencode';
  const co = readParsed(file);
  const mcp = isPlainObject(co.value?.mcp) ? co.value.mcp : {};
  const e = isPlainObject(mcp.servers) ? mcp.servers[SHADOW_NAME] : undefined;
  return { items: [
    { label: 'MCP server in opencode.json (mcp.servers.shadow)', ok: !co.error && opencodeEntryOk(c, mcp, e), fix },
    { label: 'skill link', ok: skillLinkOk(c, ocPaths(c).skills), fix },
  ] };
}

// --- Codex
function codexPaths(c) {
  return { toml: h(c, '.codex', 'config.toml'), hooks: h(c, '.codex', 'hooks.json'), skills: h(c, '.codex', 'skills') };
}
function hookDefs(hooks = {}, hooksFile = '') {
  const out = new Map();
  for (const [ev, snake] of CODEX_EVENTS) {
    (hooks?.[ev] || []).forEach((g, gi) => (g?.hooks || []).forEach((hh, hi) =>
      out.set(`${hooksFile}:${snake}:${gi}:${hi}`, JSON.stringify({ matcher: g.matcher, ...hh }))));
  }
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
  let out = toml;
  for (;;) {
    const a = out.indexOf(begin), b = out.indexOf(end);
    if (a < 0 || b < a) break;
    const before = out.slice(0, a).replace(/\s+$/, '');
    const after = out.slice(b + end.length).replace(/^\s+/, '');
    out = !before ? after : !after ? before : `${before}\n\n${after}`;
  }
  return out ? `${out.replace(/\s+$/, '')}\n` : '';
}
function codexBlock(c) {
  return [
    BEGIN, `[mcp_servers.${SHADOW_NAME}]`, `command = ${JSON.stringify(c.node)}`, `args = [${JSON.stringify(c.mcp)}]`,
    'startup_timeout_sec = 10', 'tool_timeout_sec = 3700', '', `[mcp_servers.${SHADOW_NAME}.env]`,
    "SHADOW_APP = 'codex'", END,
  ].join('\n');
}
function planCodexInstall(def, c) {
  const plan = newPlan(def);
  const P = codexPaths(c);
  const parsedHooks = parseObjectForEdit(P.hooks);
  if (parsedHooks.data.hooks !== undefined && !isPlainObject(parsedHooks.data.hooks)) throw new ConfigError(`${P.hooks}: hooks must be an object`, P.hooks);
  const data = parsedHooks.data;
  data.hooks ||= {};
  const before = hookDefs(data.hooks, P.hooks);
  for (const [ev] of CODEX_EVENTS) {
    const hook = { timeout: ev === 'Interrupt' ? 3 : 15, ...(ev === 'UserPromptSubmit' || ev === 'PostToolUse' ? { additionalContextLimit: 20000 } : {}) };
    data.hooks[ev] = hookList(c, data.hooks[ev], codexHookCmd(c), { group: ev === 'PostToolUse' ? { matcher: '.*' } : {}, hook }, true);
  }
  const hooksNext = stringifyStyled(data, parsedHooks.cur === null ? '' : parsedHooks.cur);
  if (hooksNext !== parsedHooks.cur) addWrite(plan, c, P.hooks, hooksNext, { key: `hooks (${CODEX_EVENTS.map(e => e[0]).join(', ')})`, reason: 'configure Codex hooks' });
  const after = hookDefs(data.hooks, P.hooks);
  const changed = [...after].filter(([k, v]) => before.get(k) !== v).map(([k]) => k);
  const tomlCur = readText(P.toml) ?? '';
  const base = stripTrust(stripBlock(stripBlock(tomlCur, LEGACY_BEGIN, LEGACY_END)), changed);
  const prefix = base.trim() ? base.replace(/\s*$/, '\n\n') : '';
  const tomlNext = prefix + codexBlock(c) + '\n';
  if (tomlNext !== (readText(P.toml) ?? '')) addWrite(plan, c, P.toml, tomlNext, { key: `mcp_servers.${SHADOW_NAME}`, reason: 'configure Codex MCP server' });
  planSkillLink(plan, c, P.skills);
  return plan;
}
function planCodexUninstall(def, c) {
  const plan = newPlan(def);
  const P = codexPaths(c);
  const tomlCur = readText(P.toml);
  if (tomlCur !== null) {
    const next = stripBlock(stripBlock(tomlCur, LEGACY_BEGIN, LEGACY_END));
    if (next !== tomlCur) addWrite(plan, c, P.toml, next, { key: `mcp_servers.${SHADOW_NAME}`, reason: 'remove Codex MCP server' });
  }
  if (readText(P.hooks) !== null) {
    let parsed;
    try { parsed = parseJsonc(readText(P.hooks), P.hooks); } catch (e) { throw new ConfigError(e.message, P.hooks); }
    if (!isPlainObject(parsed.value)) throw new ConfigError(`${P.hooks}: config root must be a JSON object`, P.hooks);
    let changed = false;
    const data = parsed.value;
    if (isPlainObject(data.hooks)) {
      for (const [ev] of CODEX_EVENTS) if (data.hooks[ev]) {
        const before = JSON.stringify(data.hooks[ev]);
        data.hooks[ev] = hookList(c, data.hooks[ev]);
        if (!data.hooks[ev].length) delete data.hooks[ev];
        if (JSON.stringify(data.hooks[ev]) !== before) changed = true;
      }
    }
    if (changed) addWrite(plan, c, P.hooks, stringifyStyled(data, readText(P.hooks)), { key: `hooks (${CODEX_EVENTS.map(e => e[0]).join(', ')})`, reason: 'remove Codex hooks' });
  }
  planSkillUnlink(plan, c, P.skills);
  return plan;
}
function checkCodex(def, c) {
  const P = codexPaths(c);
  const fix = 'run shadow install codex, then restart the app';
  const toml = readText(P.toml) ?? '';
  const cp = readParsed(P.hooks);
  const hooks = isPlainObject(cp.value?.hooks) ? cp.value.hooks : {};
  const where = ev => (hooks[ev] || []).findIndex(g => g?.hooks?.some(hh => isCurrentHook(c, hh.command)));
  const trusted = CODEX_EVENTS.every(([ev, snake]) => {
    const g = where(ev);
    if (g < 0) return false;
    const hi = hooks[ev][g].hooks.findIndex(x => isCurrentHook(c, x.command));
    return toml.includes(`${P.hooks}:${snake}:${g}:${hi}']\ntrusted_hash`) || toml.includes(`${P.hooks}:${snake}:${g}:${hi}']\r\ntrusted_hash`);
  });
  const items = [
    { label: 'MCP server in ~/.codex/config.toml', ok: toml.includes(BEGIN) && toml.includes(JSON.stringify(c.mcp)), fix },
    { label: '4 hooks in ~/.codex/hooks.json (mail reaches a busy chat)', ok: !cp.error && CODEX_EVENTS.every(([ev]) => where(ev) >= 0), fix },
    { label: 'skill link', ok: skillLinkOk(c, P.skills), fix },
  ];
  const notes = [];
  if (!trusted) notes.push({ label: 'hooks trusted in Codex', fix: 'the user opens Codex > Settings > Hooks and clicks "Trust all" (an agent cannot do this); until then mail to a busy Codex chat waits for the turn to end' });
  return { items, notes };
}

// --- Antigravity
function agyPaths(c) {
  return {
    mcp: h(c, '.gemini', 'config', 'mcp_config.json'),
    config: h(c, '.gemini', 'config', 'config.json'),
    projects: h(c, '.gemini', 'config', 'projects'),
    sidecars: h(c, '.gemini', 'config', 'sidecars'),
    sidecarDir: h(c, '.gemini', 'config', 'sidecars', SIDECAR),
    sidecarFile: h(c, '.gemini', 'config', 'sidecars', SIDECAR, 'sidecar.json'),
    legacySidecarDir: h(c, '.gemini', 'config', 'sidecars', LEGACY_SKILL),
    legacySidecarFile: h(c, '.gemini', 'config', 'sidecars', LEGACY_SKILL, 'sidecar.json'),
    skills: h(c, '.gemini', 'config', 'skills'),
  };
}
function planAgyInstall(def, c) {
  const plan = newPlan(def);
  const P = agyPaths(c);
  mutateJsonFile(plan, c, P.mcp, o => {
    if (o.mcpServers !== undefined && !isPlainObject(o.mcpServers)) throw new ConfigError(`${P.mcp}: mcpServers must be an object`, P.mcp);
    o.mcpServers = { ...(o.mcpServers || {}), [SHADOW_NAME]: { command: c.node, args: [c.mcp], env: { SHADOW_APP: 'agy' } } };
    delete o.mcpServers[LEGACY_NAME];
  }, { key: `mcpServers.${SHADOW_NAME}`, reason: 'configure Antigravity MCP server' });
  const cfgParsed = parseObjectForEdit(P.config);
  const cfg = cfgParsed.data;
  if (cfg.sidecars !== undefined && !isPlainObject(cfg.sidecars)) throw new ConfigError(`${P.config}: sidecars must be an object`, P.config);
  const legacyId = cfg.sidecars?.[LEGACY_SKILL]?.projectId;
  const projectId = cfg.sidecars?.[SIDECAR]?.projectId || crypto.randomUUID();
  const beforeCfg = JSON.stringify(cfg);
  cfg.sidecars ||= {};
  delete cfg.sidecars[LEGACY_SKILL];
  cfg.sidecars = { ...cfg.sidecars, [SIDECAR]: { enabled: true, projectId, schemaVersion: 1 } };
  const cfgNext = stringifyStyled(cfg, cfgParsed.cur === null ? '' : cfgParsed.cur);
  if (cfgNext !== cfgParsed.cur) addWrite(plan, c, P.config, cfgNext, { key: `sidecars.${SIDECAR}`, reason: 'register Antigravity delivery sidecar' });
  const projectFile = path.join(P.projects, `${projectId}.json`);
  const projectData = {
    id: projectId, name: SIDECAR, projectResources: {},
    permissionGrants: { permissionGrants: {}, v2Migrated: true }, settings: {}, sidecar: { sidecarId: SIDECAR },
  };
  const projectText = JSON.stringify(projectData, null, 2) + '\n';
  if (readText(projectFile) !== projectText) addWrite(plan, c, projectFile, projectText, { key: 'project', reason: 'create Antigravity sidecar project', own: true });
  const sidecarText = JSON.stringify({
    command: c.node, args: [c.cli, 'agy-deliver'], restart_policy: 'on-failure',
    display_name: 'Shadow delivery', description: 'Delivers Shadow messages into Antigravity chats.',
  }, null, 2) + '\n';
  if (readText(P.sidecarFile) !== sidecarText) addWrite(plan, c, P.sidecarFile, sidecarText, { key: 'sidecar.json', reason: 'register Antigravity delivery sidecar file', own: true });
  if (legacyId) addRemove(plan, c, path.join(P.projects, `${legacyId}.json`), 'remove legacy Antigravity project');
  addRemove(plan, c, P.legacySidecarFile, 'remove legacy Antigravity sidecar');
  addRmdir(plan, c, P.legacySidecarDir, 'remove legacy Antigravity sidecar folder');
  planSkillLink(plan, c, P.skills);
  return plan;
}
function planAgyUninstall(def, c) {
  const plan = newPlan(def);
  const P = agyPaths(c);
  if (readText(P.mcp) !== null) mutateJsonFile(plan, c, P.mcp, o => {
    if (isPlainObject(o.mcpServers)) { delete o.mcpServers[SHADOW_NAME]; delete o.mcpServers[LEGACY_NAME]; }
  }, { create: false, key: `mcpServers.${SHADOW_NAME}`, reason: 'remove Antigravity MCP server' });
  let shadowId = null, legacyId = null;
  if (readText(P.config) !== null) {
    const parsed = parseObjectForEdit(P.config);
    const data = parsed.data;
    if (isPlainObject(data.sidecars)) {
      shadowId = data.sidecars[SIDECAR]?.projectId || null;
      legacyId = data.sidecars[LEGACY_SKILL]?.projectId || null;
      delete data.sidecars[SIDECAR];
      delete data.sidecars[LEGACY_SKILL];
    }
    const next = stringifyStyled(data, readText(P.config));
    if (next !== readText(P.config)) addWrite(plan, c, P.config, next, { key: `sidecars.${SIDECAR}`, reason: 'unregister Antigravity delivery sidecar' });
  }
  if (shadowId) addRemove(plan, c, path.join(P.projects, `${shadowId}.json`), 'remove Antigravity sidecar project');
  if (legacyId) addRemove(plan, c, path.join(P.projects, `${legacyId}.json`), 'remove legacy Antigravity project');
  addRemove(plan, c, P.legacySidecarFile, 'remove legacy Antigravity sidecar');
  addRmdir(plan, c, P.legacySidecarDir, 'remove legacy Antigravity sidecar folder');
  addRemove(plan, c, P.sidecarFile, 'remove Antigravity sidecar file');
  addRmdir(plan, c, P.sidecarDir, 'remove Antigravity sidecar folder');
  planSkillUnlink(plan, c, P.skills);
  return plan;
}
function checkAgy(def, c) {
  const P = agyPaths(c);
  const fix = 'run shadow install agy, then restart Antigravity';
  const cm = readParsed(P.mcp), cc = readParsed(P.config), cs = readParsed(P.sidecarFile);
  const mcp = isPlainObject(cm.value?.mcpServers) ? cm.value.mcpServers[SHADOW_NAME] : null;
  const cfg = isPlainObject(cc.value?.sidecars) ? cc.value.sidecars[SIDECAR] : null;
  const sc = cs.value;
  const sidecarOk = Boolean(cfg?.enabled && cfg.projectId && fs.existsSync(path.join(P.projects, `${cfg.projectId}.json`))
    && isPlainObject(sc) && Array.isArray(sc.args) && samePathValue(c, sc.args[0], c.cli) && sc.args[1] === 'agy-deliver'
    && samePathValue(c, sc.command, c.node));
  const items = [
    { label: 'MCP server in ~/.gemini/config/mcp_config.json', ok: !cm.error && simpleEntryMatches(c, mcp, 'agy'), fix },
    { label: 'delivery sidecar registered', ok: !cc.error && !cs.error && sidecarOk, fix },
    { label: 'skill link', ok: skillLinkOk(c, P.skills), fix },
  ];
  const notes = [];
  try {
    const log = path.join(c.data, 'agy-deliver.log');
    const sidecarMtime = fs.statSync(P.sidecarFile).mtimeMs;
    const started = fs.existsSync(log) && fs.readFileSync(log, 'utf8').split('\n').slice(-200).some(l => {
      try { const e = JSON.parse(l); return e.event === 'start' && e.env_ok && Date.parse(e.at) > sidecarMtime; } catch { return false; }
    });
    if (!started) notes.push({ label: 'sidecar has not started inside Antigravity yet', fix: 'restart Antigravity and wait 30 s; if it still has not started, read data/agy-deliver.log' });
  } catch { /* sidecar file missing: already reported above */ }
  return { items, notes };
}

// ---------------------------------------------------------------------------
// Manual harnesses, checks, scan and orchestration

export function manualSpec(def, c) {
  const env = { SHADOW_APP: def.id };
  const args = [c.mcp];
  const json = JSON.stringify({ command: c.node, args, env });
  return { server: SHADOW_NAME, command: c.node, args, env, json };
}

function checkManualHarness(def, c) {
  const manual = manualSpec(def, c);
  return {
    items: [],
    notes: [{ label: 'Manual configuration required: vendor MCP config format is not documented precisely', fix: `add this stdio MCP server to ${def.label} by hand: ${manual.json}` }],
    manual,
  };
}

function checkHarness(def, c) {
  switch (def.adapter) {
    case 'claude': return checkClaude(def, c);
    case 'codex': return checkCodex(def, c);
    case 'agy': return checkAgy(def, c);
    case 'opencode': return checkOpencode(def, c);
    case 'json': return checkJsonHarness(def, c);
    case 'continue': return checkContinueHarness(def, c);
    case 'goose': return checkGooseHarness(def, c);
    case 'aider': return checkAiderHarness(def, c);
    case 'manual': return checkManualHarness(def, c);
    default: throw new Error(`No check adapter for ${def.adapter}`);
  }
}

function planInstall(def, c) {
  if (def.adapter === 'manual') {
    const plan = newPlan(def);
    plan.manual = manualSpec(def, c);
    return plan;
  }
  switch (def.adapter) {
    case 'claude': return planClaudeInstall(def, c);
    case 'codex': return planCodexInstall(def, c);
    case 'agy': return planAgyInstall(def, c);
    case 'opencode': return planOpencodeInstall(def, c);
    case 'json': return planJsonInstall(def, c);
    case 'continue': return planContinueInstall(def, c);
    case 'goose': return planGooseInstall(def, c);
    case 'aider': return planAiderInstall(def, c);
    default: throw new Error(`No install adapter for ${def.adapter}`);
  }
}

function planUninstall(def, c) {
  if (def.adapter === 'manual') {
    const plan = newPlan(def);
    plan.manual = manualSpec(def, c);
    return plan;
  }
  switch (def.adapter) {
    case 'claude': return planClaudeUninstall(def, c);
    case 'codex': return planCodexUninstall(def, c);
    case 'agy': return planAgyUninstall(def, c);
    case 'opencode': return planOpencodeUninstall(def, c);
    case 'json': return planJsonUninstall(def, c);
    case 'continue': return planContinueUninstall(def, c);
    case 'goose': return planGooseUninstall(def, c);
    case 'aider': return planAiderUninstall(def, c);
    default: throw new Error(`No uninstall adapter for ${def.adapter}`);
  }
}

export function statusFor(def, c, det = detectHarness(def, c)) {
  const configFile = def.configFiles ? chooseConfigFile(def, c) : null;
  const base = {
    id: def.id, label: def.label, tier: def.tier, adapter: def.adapter,
    capabilities: def.capabilities, detected: det.present, reasons: det.reasons,
    capabilityLevel: capabilityLevelFor(def, c, det),
    configFile, displayConfig: configFile ? displayPath(configFile, c) : null,
    status: det.present ? 'not-configured' : 'not-detected', items: [], notes: [], manual: null, error: null,
  };
  if (!det.present) return base;
  try {
    const r = checkHarness(def, c);
    base.items = r.items || [];
    base.notes = r.notes || [];
    if (r.manual) base.manual = r.manual;
    if (def.adapter === 'manual') {
      base.status = 'manual';
      base.manual = base.manual || manualSpec(def, c);
      base.displayConfig = 'manual';
      return base;
    }
    const items = base.items;
    const ok = items.length > 0 && items.every(it => it.ok);
    if (ok) base.status = 'configured';
    else if (items.some(it => !it.ok && /invalid JSON|parse error|corrupt/i.test(`${it.fix || ''} ${it.label || ''}`))) base.status = 'config-error';
    else base.status = 'not-configured';
  } catch (e) {
    base.status = 'config-error';
    base.error = e.message;
  }
  return base;
}

export function scanHarnesses(options = {}) {
  const c = options.c || makeContext(options);
  return HARNESSES.map(def => statusFor(def, c, detectHarness(def, c)));
}

function reasonDisplay(reason, c) {
  if (!reason) return '';
  if (reason.startsWith('PATH ')) return reason;
  if (/extension storage$/i.test(reason)) return reason;
  return displayPath(reason, c);
}

export function formatScan(results, options = {}) {
  const c = options.c || makeContext(options);
  const detected = results.filter(r => r.detected);
  if (!detected.length) return 'No supported harnesses detected in your home folder or PATH.\n';
  const statusLabel = {
    configured: 'configured', 'not-configured': 'not configured', 'config-error': 'config error', manual: 'manual',
  };
  const lines = [`Detected harnesses (${detected.length}):`];
  for (const r of detected) {
    lines.push(`${r.status === 'configured' ? '✓' : '•'} ${r.label} (${r.id}) — tier ${r.tier}, adapter ${r.adapter} — ${statusLabel[r.status] || r.status}`);
    if (r.reasons.length) lines.push(`    detected: ${r.reasons.map(x => reasonDisplay(x, c)).join(', ')}`);
    lines.push(`    config: ${r.displayConfig || 'manual (vendor MCP format not verified)'}`);
    lines.push(`    capabilities: model=${r.capabilities.model} agent=${r.capabilities.agent}`);
    if (r.capabilityLevel) {
      const cap = r.capabilityLevel;
      lines.push(`    level: ${cap.level}${cap.missing.length ? ` — cannot ${cap.missing.join(', ')}` : ' — wake, new session, model select'}`);
    }
    if (r.status === 'manual' && r.manual) {
      lines.push(`    command: ${r.manual.json}`);
      lines.push(`    fix: add this stdio MCP server by hand in ${r.label}`);
    } else {
      for (const item of r.items || []) if (!item.ok) {
        lines.push(`    ✗ ${item.label}`);
        if (item.fix) lines.push(`        fix: ${item.fix}`);
      }
      for (const note of r.notes || []) {
        lines.push(`    ! ${note.label}`);
        if (note.fix) lines.push(`        fix: ${note.fix}`);
      }
      if (r.error) lines.push(`    ✗ ${r.error}`);
      if (r.status !== 'configured') lines.push(`    fix: run shadow install ${r.id}`);
    }
  }
  return lines.join('\n') + '\n';
}

function resolveTargets(ids, { all = false, c, mode }) {
  const list = ids || [];
  if (list.length) {
    const out = [], seen = new Set();
    for (const raw of list) {
      const def = byId(raw);
      if (!def) throw new Error(`Unknown harness "${raw}". Run shadow scan to see detected harnesses; ids are listed in references/HARNESSES.md.`);
      if (!seen.has(def.id)) { seen.add(def.id); out.push(def); }
    }
    return out;
  }
  if (mode === 'uninstall') return HARNESSES;
  return HARNESSES.filter(def => detectHarness(def, c).present);
}

function safePlan(fn, def, c, action) {
  try { return { plan: fn(def, c) }; }
  catch (e) {
    return { error: e };
  }
}

export function executeInstall({ ids = [], all = false, dryRun = false, c = makeContext(), out = process.stdout } = {}) {
  const say = line => out.write(`${line}\n`);
  let targets;
  try { targets = resolveTargets(ids, { all, c, mode: 'install' }); }
  catch (e) { say(`✗ ${e.message}`); return { exitCode: 1, results: [], errors: [{ error: e.message }] }; }
  const results = [], errors = [];
  if (dryRun) say('Dry run: no files will be created or changed.');
  if (!targets.length) {
    say('No supported harnesses detected. Open a harness once, or pass one by name (for example: shadow install cursor).');
    return { exitCode: 0, results, errors };
  }
  for (const def of targets) {
    const got = safePlan(planInstall, def, c, 'install');
    if (got.error) {
      const e = got.error;
      errors.push({ id: def.id, label: def.label, error: e.message });
      say(`✗ ${def.label} (${def.id}): ${e.message}`);
      if (e.file) say(`    fix: repair or restore ${displayPath(e.file, c)} (a .bak-shadow backup may exist), then run shadow install ${def.id}`);
      continue;
    }
    const plan = got.plan;
    const changes = describePlanChanges(plan, c);
    const result = { id: def.id, label: def.label, changes: plan.changes, changeLines: changes, manual: plan.manual || null, written: 0, error: null };
    if (plan.manual) {
      const m = plan.manual;
      say(`• ${def.label} (${def.id}): manual — vendor MCP config format is not documented precisely; nothing was written`);
      say('    add this stdio MCP server by hand:');
      say(`    command: ${m.command}`);
      say(`    args: ${JSON.stringify(m.args)}`);
      say(`    env: ${JSON.stringify(m.env)}`);
      say(`    json: ${m.json}`);
      results.push(result);
      continue;
    }
    if (!plan.changes.length) {
      say(`✓ ${def.label} (${def.id}): already configured (no changes)`);
      results.push(result);
      continue;
    }
    say(`${dryRun ? '•' : '✓'} ${def.label} (${def.id}): ${dryRun ? `would change ${plan.changes.length} item(s)` : `applying ${plan.changes.length} change(s)`}`);
    for (const line of changes) say(`    ${line}`);
    if (!dryRun) {
      try {
        result.written = applyPlan(plan, c);
        say(`    done: ${result.written} change(s) applied`);
      } catch (e) {
        result.error = e.message;
        errors.push({ id: def.id, label: def.label, error: e.message });
        say(`    ✗ failed: ${e.message}`);
        say(`        fix: check permissions for the file above, then run shadow install ${def.id}`);
      }
    }
    results.push(result);
  }
  if (errors.length) say(`\n${errors.length} harness(es) need attention.`);
  else if (!dryRun) {
    const written = results.filter(r => r.written > 0).length;
    say(written ? `\nInstalled into ${written} harness(es). Restart those apps so they load the shadow MCP server.` : '\nNothing to change.');
  } else {
    say('\nDry run complete: nothing was modified.');
  }
  return { exitCode: errors.length ? 1 : 0, results, errors };
}

export function executeUninstall({ ids = [], all = false, dryRun = false, c = makeContext(), out = process.stdout } = {}) {
  const say = line => out.write(`${line}\n`);
  let targets;
  try { targets = resolveTargets(ids, { all, c, mode: 'uninstall' }); }
  catch (e) { say(`✗ ${e.message}`); return { exitCode: 1, results: [], errors: [{ error: e.message }] }; }
  const explicit = (ids && ids.length > 0);
  const results = [], errors = [];
  if (dryRun) say('Dry run: no files will be created or changed.');
  let changedCount = 0;
  for (const def of targets) {
    const got = safePlan(planUninstall, def, c, 'uninstall');
    if (got.error) {
      const e = got.error;
      errors.push({ id: def.id, label: def.label, error: e.message });
      say(`✗ ${def.label} (${def.id}): ${e.message}`);
      if (e.file) say(`    fix: repair or restore ${displayPath(e.file, c)} then run shadow uninstall --all again`);
      continue;
    }
    const plan = got.plan;
    const result = { id: def.id, label: def.label, changes: plan.changes, changeLines: describePlanChanges(plan, c), written: 0, error: null };
    if (plan.manual) {
      if (explicit) say(`• ${def.label} (${def.id}): manual — Shadow never wrote this harness's config; remove its shadow server by hand if you added one`);
      results.push(result);
      continue;
    }
    if (!plan.changes.length) {
      if (explicit) say(`✓ ${def.label} (${def.id}): nothing to remove`);
      results.push(result);
      continue;
    }
    const changes = result.changeLines;
    say(`${dryRun ? '•' : '✓'} ${def.label} (${def.id}): ${dryRun ? `would remove ${plan.changes.length} item(s)` : `removing ${plan.changes.length} item(s)`}`);
    for (const line of changes) say(`    ${line}`);
    if (!dryRun) {
      try {
        result.written = applyPlan(plan, c);
        changedCount += result.written;
      } catch (e) {
        result.error = e.message;
        errors.push({ id: def.id, label: def.label, error: e.message });
        say(`    ✗ failed: ${e.message}`);
        say(`        fix: check permissions for the file above, then run shadow uninstall --all again`);
      }
    }
    results.push(result);
  }
  if (errors.length) say(`\n${errors.length} harness(es) need attention.`);
  else if (dryRun) say('\nDry run complete: nothing was modified.');
  else say(changedCount ? `\nRemoved Shadow entries from harness configs (${changedCount} change(s)). Repository and data/ were kept.` : '\nNothing to remove.');
  return { exitCode: errors.length ? 1 : 0, results, errors };
}

export function executeDoctorAll({ c = makeContext(), out = process.stdout } = {}) {
  const say = line => out.write(`${line}\n`);
  let bad = 0;
  const results = [];
  for (const def of HARNESSES) {
    const det = detectHarness(def, c);
    let hasConfig = false;
    if (!det.present) {
      for (const f of def.configFiles ? def.configFiles(c) : []) {
        try { if (fs.existsSync(f) && !fs.statSync(f).isDirectory()) { hasConfig = true; break; } } catch { /* ignore */ }
      }
      // Skill links created by a previous install also count even if the harness folder was moved away.
      const skills = def.skillsDir ? def.skillsDir(c) : null;
      if (skills && fs.existsSync(pjoin(c.platform, skills, SHADOW_NAME))) hasConfig = true;
    }
    if (!det.present && !hasConfig) continue;
    const st = statusFor(def, c, det);
    results.push(st);
  }
  for (const st of results) {
    const cap = st.capabilityLevel || capabilityLevelFor(byId(st.id), c);
    const capLine = `  level: ${cap.level}${cap.missing.length ? ` — cannot ${cap.missing.join(', ')}` : ' — wake, new session, model select'}`;
    if (st.status === 'manual') {
      say(`• ${st.label} (${st.id}): manual — vendor MCP config format is not documented precisely`);
      say(capLine);
      for (const note of st.notes || []) if (note.fix) say(`      fix: ${note.fix}`);
      continue;
    }
    if (st.status === 'configured') {
      say(`✓ ${st.label} (${st.id}): configured`);
      say(capLine);
      for (const note of st.notes || []) { say(`  ! ${note.label}`); if (note.fix) say(`      fix: ${note.fix}`); }
      continue;
    }
    const label = st.status === 'config-error' ? 'config error' : st.status === 'not-configured' ? 'not configured' : st.status;
    say(`✗ ${st.label} (${st.id}): ${label}`);
    say(capLine);
    if (st.error) { bad++; say(`  ✗ ${st.error}`); say(`      fix: repair or restore ${st.displayConfig || 'its config file'} (a .bak-shadow backup may exist), then run shadow install ${st.id}`); }
    for (const item of st.items || []) {
      say(`  ${item.ok ? '✓' : '✗'} ${item.label}`);
      if (!item.ok) { bad++; if (item.fix) say(`      fix: ${item.fix}`); }
    }
    for (const note of st.notes || []) { say(`  ! ${note.label}`); if (note.fix) say(`      fix: ${note.fix}`); }
    if (!(st.items || []).length && !st.error) { bad++; say(`  fix: run shadow install ${st.id}`); }
  }
  if (!results.length) say('No supported harnesses detected; nothing to check. Run shadow scan to see what is installed.');
  else if (bad) say(`\n${bad} item(s) need attention.`);
  else say('\nAll detected harnesses are configured.');
  return { exitCode: bad ? 1 : 0, results, bad };
}

// ---------------------------------------------------------------------------
// --system: only the `shadow` launcher, never any user's harness config

export function systemLauncherSpec({ platform = process.platform, env = process.env, node = NODE, cli = CLI_PATH } = {}) {
  const win = platform === 'win32';
  const dir = env.SHADOW_SYSTEM_BIN
    || (win ? pjoin('win32', env.ProgramData || 'C:\\ProgramData', 'ShadowMeshBridge', 'bin') : '/usr/local/bin');
  const file = pjoin(platform, dir, win ? 'shadow.cmd' : 'shadow');
  let content;
  if (win) {
    const q = s => `"${String(s).replace(/%/g, '%%').replace(/"/g, '\\"')}"`;
    content = `@echo off\r\n${q(node)} ${q(cli)} %*\r\n`;
  } else {
    content = `#!/bin/sh\n# ShadowMeshBridge launcher (created by shadow install --system)\nexec ${shellQuote(node, platform)} ${shellQuote(cli, platform)} "$@"\n`;
  }
  return { platform, dir, file, content };
}

export function executeSystemInstall({ dryRun = false, c = makeContext(), out = process.stdout, platform = process.platform, env = process.env } = {}) {
  const say = line => out.write(`${line}\n`);
  const spec = systemLauncherSpec({ platform, env, node: c.node, cli: c.cli });
  let cur = null;
  try { cur = readText(spec.file); }
  catch (e) {
    say(`✗ cannot read ${spec.file}: ${e.message}`);
    say('    fix: check permissions for that path, or set SHADOW_SYSTEM_BIN to a writable folder on PATH');
    return { exitCode: 1, file: spec.file, error: e.message };
  }
  if (cur === spec.content) {
    say(`✓ ${spec.file}: shadow launcher already installed (no changes; no user harness config was touched)`);
    return { exitCode: 0, file: spec.file, changed: false, dryRun };
  }
  if (dryRun) {
    say(`• ${spec.file}: would install the shadow launcher (no user harness config would be touched)`);
    if (cur !== null) say(`    write ${spec.file} (existing file backed up once as ${spec.file}.bak-shadow)`);
    else say(`    write ${spec.file}`);
    return { exitCode: 0, file: spec.file, changed: false, dryRun, wouldChange: true };
  }
  try {
    const had = cur !== null;
    const needBackup = had && !fs.existsSync(`${spec.file}.bak-shadow`);
    if (had) backupOnce(spec.file);
    atomicWrite(spec.file, spec.content);
    if (platform !== 'win32') {
      try { fs.chmodSync(spec.file, 0o755); } catch { /* best effort */ }
    }
    say(`✓ installed shadow launcher: ${spec.file}${needBackup ? ` (backup: ${spec.file}.bak-shadow)` : ''}`);
    say('  Only the shadow command was installed; no harness config in any user home was modified.');
    return { exitCode: 0, file: spec.file, changed: true, backup: needBackup, dryRun };
  } catch (e) {
    const perm = ['EACCES', 'EPERM', 'EROFS'].includes(e.code) || /permission|denied/i.test(e.message);
    say(`✗ cannot install shadow launcher at ${spec.file}: ${e.message}`);
    say(`    fix: ${perm ? 're-run with admin/root, or set SHADOW_SYSTEM_BIN to a writable folder on PATH' : 'check the path and permissions'}`);
    return { exitCode: 1, file: spec.file, error: e.message };
  }
}
