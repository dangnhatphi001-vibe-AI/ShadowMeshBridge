// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Platform paths and lookups for Windows, Linux and macOS. Pure helpers take
// an explicit platform/env/home so they can be unit-tested on any OS.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SUPPORTED_PLATFORMS = ['win32', 'linux', 'darwin'];
export const isWindows = (platform = process.platform) => platform === 'win32';

// Split an env path list. Uses the platform delimiter (';' on Windows, ':'
// elsewhere); ';' is also accepted on Windows for legacy values.
export function splitPathList(value, platform = process.platform) {
  if (!value) return [];
  const delimiter = isWindows(platform) ? ';' : ':';
  return String(value).split(delimiter).map(s => s.trim()).filter(Boolean);
}

// Where Claude desktop keeps claude-code-sessions session records.
export function claudeSessionDirs({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const join = isWindows(platform) ? path.win32.join : path.posix.join;
  if (isWindows(platform)) {
    const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    const roaming = env.APPDATA || join(home, 'AppData', 'Roaming');
    return [join(local, 'Claude-Data'), join(roaming, 'Claude')];
  }
  if (platform === 'darwin') {
    const support = join(home, 'Library', 'Application Support');
    return [join(support, 'Claude'), join(support, 'Claude-Data')];
  }
  const config = env.XDG_CONFIG_HOME || join(home, '.config');
  return [join(config, 'Claude'), join(config, 'Claude-Data')];
}

// Candidate locations of Antigravity's language_server binary, best first.
export function agyExeCandidates({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (env.SHADOW_AGY_EXE) return [env.SHADOW_AGY_EXE];
  if (isWindows(platform)) {
    const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
    return [path.win32.join(local, 'Programs', 'antigravity', 'resources', 'bin', 'language_server.exe')];
  }
  if (platform === 'darwin') {
    return [
      '/Applications/Antigravity.app/Contents/Resources/bin/language_server',
      path.posix.join(home, 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'bin', 'language_server'),
    ];
  }
  return [
    '/opt/antigravity/resources/bin/language_server',
    path.posix.join(home, '.local', 'share', 'antigravity', 'resources', 'bin', 'language_server'),
    '/usr/lib/antigravity/resources/bin/language_server',
    '/usr/share/antigravity/resources/bin/language_server',
  ];
}

export const codexExeName = (platform = process.platform) => (isWindows(platform) ? 'codex.exe' : 'codex');

// Find an executable on PATH without invoking a shell (no injection surface).
// On Windows, PATHEXT extensions are tried when the name has none.
export function findOnPath(name, { platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  const join = isWindows(platform) ? path.win32.join : path.posix.join;
  const names = [name];
  if (isWindows(platform) && !path.win32.extname(name)) {
    for (const ext of splitPathList(env.PATHEXT || '.EXE;.CMD;.BAT', platform)) names.push(name + ext.toLowerCase());
  }
  for (const dir of splitPathList(env.PATH || '', platform)) {
    for (const candidate of names) {
      const full = join(dir, candidate);
      if (exists(full)) return full;
    }
  }
  return null;
}

// Path equality: case-insensitive only where the filesystem usually is
// (Windows); separators are normalized either way.
export function samePath(a, b, platform = process.platform) {
  if (!a || !b) return false;
  const norm = p => {
    const s = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
    return isWindows(platform) ? s.toLowerCase() : s;
  };
  return norm(a) === norm(b);
}

// Directory symlink type: junctions need no admin rights on Windows;
// POSIX systems use plain directory symlinks.
export const symlinkType = (platform = process.platform) => (isWindows(platform) ? 'junction' : 'dir');

export function openPathCommand(target, { platform = process.platform, env = process.env } = {}) {
  if (env.SHADOW_OPEN_EXE) {
    const args = [];
    if (env.SHADOW_OPEN_SCRIPT) args.push(env.SHADOW_OPEN_SCRIPT);
    args.push(target);
    return { exe: env.SHADOW_OPEN_EXE, args };
  }
  if (isWindows(platform)) return { exe: 'explorer.exe', args: [target] };
  if (platform === 'darwin') return { exe: 'open', args: [target] };
  return { exe: 'xdg-open', args: [target] };
}

// Atomically replace `file` with `tmp`. On Windows, concurrent writers/readers
// or a scanner can transiently hold the destination, making rename fail with
// EPERM/EACCES/EBUSY; retry briefly instead of losing the caller's write. The
// temp file is removed if every attempt fails.
export async function replaceFile(tmp, file, { platform = process.platform, attempts = 15, delayMs = 10,
  rename = fs.promises.rename, unlink = fs.promises.unlink } = {}) {
  let last;
  for (let i = 0; i < Math.max(1, attempts); i++) {
    try { await rename(tmp, file); return; }
    catch (e) {
      last = e;
      if (!isWindows(platform) || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) break;
      if (i + 1 < attempts && delayMs) {
        const wait = Math.min(200, delayMs * (i + 1)) + Math.floor(Math.random() * delayMs);
        await new Promise(r => setTimeout(r, wait));
      }
    }
  }
  try { await unlink(tmp); } catch { /* temp cleanup only */ }
  throw last;
}

// Quote one argument for the shell that runs hook commands.
export function shellQuote(value, platform = process.platform) {
  const s = String(value);
  if (isWindows(platform)) return `"${s.replace(/"/g, '\\"')}"`;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

// Parse `ps -o ppid=,comm=` output (macOS ancestor walk).
export function parsePsPpidComm(out) {
  const m = String(out ?? '').trim().match(/^(\d+)\s+(.+)$/);
  return m ? { ppid: Number(m[1]), comm: m[2].trim() } : null;
}

// Parse `ps -axo pid=,comm=` output (macOS running-process lookup).
export function parsePsPidComm(out) {
  return String(out ?? '').split('\n').map(line => {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    return m ? { pid: Number(m[1]), comm: m[2].trim() } : null;
  }).filter(Boolean);
}

// Parse the PPid line of a Linux /proc/<pid>/status file.
export function parseProcStatusPpid(status) {
  const m = String(status ?? '').match(/^PPid:\s*(\d+)$/m);
  return m ? Number(m[1]) : 0;
}

export const baseName = p => String(p ?? '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';

// OpenCode user directories. Verified on OpenCode 2.6.4 (Linux) with `opencode debug
// paths` and the CLI path code: data/cache/state/config all follow the XDG vars
// with .local/share, .cache, .local/state and .config fallbacks on every OS.
// OPENCODE_CONFIG_DIR and OPENCODE_DB are the app's own overrides; SHADOW_OPENCODE_*
// let tests point at a fake store without touching real OpenCode data.
export function opencodePaths({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const win = isWindows(platform);
  const join = win ? path.win32.join : path.posix.join;
  const isAbs = win ? path.win32.isAbsolute : path.posix.isAbsolute;
  const xdg = (name, fallback) => env[name] || join(home, ...fallback);
  const config = env.SHADOW_OPENCODE_CONFIG_DIR || env.OPENCODE_CONFIG_DIR || join(xdg('XDG_CONFIG_HOME', ['.config']), 'opencode');
  const data = env.SHADOW_OPENCODE_DATA_DIR || join(xdg('XDG_DATA_HOME', ['.local', 'share']), 'opencode');
  const state = env.SHADOW_OPENCODE_STATE_DIR || join(xdg('XDG_STATE_HOME', ['.local', 'state']), 'opencode');
  const cache = env.SHADOW_OPENCODE_CACHE_DIR || join(xdg('XDG_CACHE_HOME', ['.cache']), 'opencode');
  let db = env.SHADOW_OPENCODE_DB || env.OPENCODE_DB || join(data, 'opencode.db');
  if (!env.SHADOW_OPENCODE_DB && env.OPENCODE_DB && env.OPENCODE_DB !== ':memory:' && !isAbs(env.OPENCODE_DB)) db = join(data, env.OPENCODE_DB);
  if (db === ':memory:') db = null;
  return { config, data, state, cache, db, serviceFile: join(state, 'service.json'), skills: join(config, 'skills') };
}
