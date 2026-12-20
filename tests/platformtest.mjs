// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Platform path logic for Windows/Linux/macOS, testable on any OS by passing
// an explicit platform/env/home. Never touches real app configs.
//   node tests/platformtest.mjs
import assert from 'node:assert/strict';
import { agyExeCandidates, claudeSessionDirs, codexExeName, findOnPath, opencodePaths, parseProcStatusPpid,
  parsePsPidComm, parsePsPpidComm, replaceFile, samePath, shellQuote, splitPathList, symlinkType } from '../scripts/platform.mjs';

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };
const eq = (actual, expected, msg) => {
  try { assert.deepEqual(actual, expected); check(true, msg); }
  catch { check(false, `${msg} → got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`); }
};

// Claude session stores per OS
eq(claudeSessionDirs({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, home: 'C:\\Users\\a' }),
  ['C:\\Users\\a\\AppData\\Local\\Claude-Data', 'C:\\Users\\a\\AppData\\Roaming\\Claude'], 'win32 Claude dirs from LOCALAPPDATA/APPDATA');
eq(claudeSessionDirs({ platform: 'win32', env: {}, home: 'C:\\Users\\a' }),
  ['C:\\Users\\a\\AppData\\Local\\Claude-Data', 'C:\\Users\\a\\AppData\\Roaming\\Claude'], 'win32 Claude dirs fall back to home');
eq(claudeSessionDirs({ platform: 'linux', env: {}, home: '/home/a' }),
  ['/home/a/.config/Claude', '/home/a/.config/Claude-Data'], 'linux Claude dirs under ~/.config');
eq(claudeSessionDirs({ platform: 'linux', env: { XDG_CONFIG_HOME: '/xdg' }, home: '/home/a' }),
  ['/xdg/Claude', '/xdg/Claude-Data'], 'linux Claude dirs honor XDG_CONFIG_HOME');
eq(claudeSessionDirs({ platform: 'darwin', env: {}, home: '/Users/a' }),
  ['/Users/a/Library/Application Support/Claude', '/Users/a/Library/Application Support/Claude-Data'], 'darwin Claude dirs under Application Support');

// Antigravity language_server candidates per OS
eq(agyExeCandidates({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\L' }, home: 'C:\\Users\\a' }),
  ['C:\\L\\Programs\\antigravity\\resources\\bin\\language_server.exe'], 'win32 language_server.exe under LOCALAPPDATA');
eq(agyExeCandidates({ platform: 'linux', env: {}, home: '/home/a' }),
  ['/opt/antigravity/resources/bin/language_server',
   '/home/a/.local/share/antigravity/resources/bin/language_server',
   '/usr/lib/antigravity/resources/bin/language_server',
   '/usr/share/antigravity/resources/bin/language_server'], 'linux language_server candidates, /opt first');
eq(agyExeCandidates({ platform: 'darwin', env: {}, home: '/Users/a' }),
  ['/Applications/Antigravity.app/Contents/Resources/bin/language_server',
   '/Users/a/Applications/Antigravity.app/Contents/Resources/bin/language_server'], 'darwin language_server inside Antigravity.app');
eq(agyExeCandidates({ platform: 'linux', env: { SHADOW_AGY_EXE: '/custom/ls' }, home: '/home/a' }),
  ['/custom/ls'], 'SHADOW_AGY_EXE override wins on every OS');

// Env path lists use the platform delimiter
eq(splitPathList('C:\\a;C:\\b', 'win32'), ['C:\\a', 'C:\\b'], 'win32 path list splits on ;');
eq(splitPathList('/a:/b', 'linux'), ['/a', '/b'], 'linux path list splits on :');
eq(splitPathList('/a:/b', 'darwin'), ['/a', '/b'], 'darwin path list splits on :');
eq(splitPathList('', 'linux'), [], 'empty path list is empty');

// Codex executable name + PATH lookup without a shell
check(codexExeName('win32') === 'codex.exe' && codexExeName('linux') === 'codex' && codexExeName('darwin') === 'codex',
  'codex.exe only on Windows');
const fakeFs = files => p => files.includes(p);
check(findOnPath('codex', { platform: 'linux', env: { PATH: '/usr/bin:/opt/bin' }, exists: fakeFs(['/opt/bin/codex']) }) === '/opt/bin/codex',
  'linux PATH lookup finds codex');
check(findOnPath('codex.exe', { platform: 'win32', env: { PATH: 'C:\\bin;D:\\tools' }, exists: fakeFs(['D:\\tools\\codex.exe']) }) === 'D:\\tools\\codex.exe',
  'win32 PATH lookup finds codex.exe');
check(findOnPath('node', { platform: 'win32', env: { PATH: 'C:\\bin', PATHEXT: '.EXE;.CMD' }, exists: fakeFs(['C:\\bin\\node.exe']) }) === 'C:\\bin\\node.exe',
  'win32 PATH lookup tries PATHEXT');
check(findOnPath('codex', { platform: 'darwin', env: { PATH: '/usr/bin' }, exists: fakeFs([]) }) === null,
  'PATH lookup returns null when absent');

// Path comparison + symlink type + shell quoting
check(samePath('C:\\Tools\\Shadow', 'c:/tools/shadow', 'win32'), 'win32 path compare is case-insensitive');
check(!samePath('/home/a/Tools', '/home/a/tools', 'linux'), 'linux path compare is case-sensitive');
check(samePath('/home/a/Tools/', '/home/a/Tools', 'darwin'), 'darwin path compare ignores trailing slash');
check(symlinkType('win32') === 'junction' && symlinkType('linux') === 'dir' && symlinkType('darwin') === 'dir',
  'junction only on Windows');
check(shellQuote('/home/a b/cli.mjs', 'linux') === `'/home/a b/cli.mjs'`, 'posix hook path is single-quoted');
check(shellQuote("C:\\a b\\cli.mjs", 'win32') === '"C:\\a b\\cli.mjs"', 'win32 hook path is double-quoted');

// OpenCode store/config directories: XDG vars with ~/.config / ~/.local fallbacks on every OS.
eq(opencodePaths({ platform: 'linux', env: {}, home: '/home/a' }), {
  config: '/home/a/.config/opencode', data: '/home/a/.local/share/opencode', state: '/home/a/.local/state/opencode',
  cache: '/home/a/.cache/opencode', db: '/home/a/.local/share/opencode/opencode.db',
  serviceFile: '/home/a/.local/state/opencode/service.json', skills: '/home/a/.config/opencode/skills',
}, 'linux OpenCode paths use ~/.config and ~/.local defaults');
eq(opencodePaths({ platform: 'linux', env: { XDG_CONFIG_HOME: '/x/c', XDG_DATA_HOME: '/x/d', XDG_STATE_HOME: '/x/s', XDG_CACHE_HOME: '/x/k' }, home: '/home/a' }), {
  config: '/x/c/opencode', data: '/x/d/opencode', state: '/x/s/opencode', cache: '/x/k/opencode',
  db: '/x/d/opencode/opencode.db', serviceFile: '/x/s/opencode/service.json', skills: '/x/c/opencode/skills',
}, 'linux OpenCode paths honor XDG vars');
eq(opencodePaths({ platform: 'darwin', env: {}, home: '/Users/a' }).db, '/Users/a/.local/share/opencode/opencode.db',
  'darwin OpenCode db under ~/.local/share fallback');
eq(opencodePaths({ platform: 'win32', env: {}, home: 'C:\\Users\\a' }).config, 'C:\\Users\\a\\.config\\opencode',
  'win32 OpenCode config under home fallback');
eq(opencodePaths({ platform: 'win32', env: {}, home: 'C:\\Users\\a' }).skills, 'C:\\Users\\a\\.config\\opencode\\skills',
  'win32 OpenCode skills dir');
eq(opencodePaths({ platform: 'linux', env: { OPENCODE_CONFIG_DIR: '/custom/cfg' }, home: '/home/a' }),
  { ...opencodePaths({ platform: 'linux', env: {}, home: '/home/a' }), config: '/custom/cfg', skills: '/custom/cfg/skills' },
  'OPENCODE_CONFIG_DIR moves config and skills');
eq(opencodePaths({ platform: 'linux', env: { OPENCODE_DB: 'state.db' }, home: '/home/a' }).db,
  '/home/a/.local/share/opencode/state.db', 'relative OPENCODE_DB resolves under data dir');
eq(opencodePaths({ platform: 'linux', env: { OPENCODE_DB: '/abs/x.db' }, home: '/home/a' }).db,
  '/abs/x.db', 'absolute OPENCODE_DB is used as is');
eq(opencodePaths({ platform: 'linux', env: { OPENCODE_DB: ':memory:' }, home: '/home/a' }).db, null,
  ':memory: OPENCODE_DB disables the store');
eq(opencodePaths({ platform: 'linux', env: { SHADOW_OPENCODE_DB: '/n.db', OPENCODE_DB: '/o.db' }, home: '/home/a' }).db,
  '/n.db', 'SHADOW_OPENCODE_DB wins over OPENCODE_DB');

// Process-output parsers (macOS ps, Linux /proc)
eq(parsePsPpidComm('  1234 /Applications/Claude.app/Contents/MacOS/Claude'),
  { ppid: 1234, comm: '/Applications/Claude.app/Contents/MacOS/Claude' }, 'parse ps ppid/comm');
check(parsePsPpidComm('garbage') === null, 'parse ps ppid/comm degrades to null');
eq(parsePsPidComm('  10 /usr/local/bin/codex\n  11 node\n'),
  [{ pid: 10, comm: '/usr/local/bin/codex' }, { pid: 11, comm: 'node' }], 'parse ps pid/comm list');
check(parseProcStatusPpid('Name:\tclaude\nPPid:\t4242\n') === 4242, 'parse /proc status PPid');
check(parseProcStatusPpid('Name:\tclaude\n') === 0, 'missing PPid degrades to 0');

// Atomic replace: Windows sharing violations are retried, final failures clean up.
const locked = () => Object.assign(new Error('locked'), { code: 'EPERM' });
let renameCalls = 0; const unlinked = [];
await replaceFile('/tmp/x.tmp', '/tmp/x', { platform: 'win32', attempts: 4, delayMs: 0,
  rename: async () => { renameCalls++; if (renameCalls < 3) throw locked(); },
  unlink: async p => { unlinked.push(p); } });
check(renameCalls === 3 && unlinked.length === 0, 'replaceFile retries transient Windows rename locks and succeeds');
let failCalls = 0, failCode = null; const removed = [];
try {
  await replaceFile('/tmp/y.tmp', '/tmp/y', { platform: 'win32', attempts: 3, delayMs: 0,
    rename: async () => { failCalls++; throw locked(); }, unlink: async p => { removed.push(p); } });
} catch (e) { failCode = e.code; }
check(failCalls === 3 && failCode === 'EPERM' && removed.length === 1 && removed[0] === '/tmp/y.tmp',
  'replaceFile cleans the temp file and rethrows after retries are exhausted');
let linuxCalls = 0, missingCalls = 0, missingUnlinked = 0;
try {
  await replaceFile('/tmp/z.tmp', '/tmp/z', { platform: 'win32', attempts: 5, delayMs: 0,
    rename: async () => { missingCalls++; throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
    unlink: async () => { missingUnlinked++; } });
} catch {}
try {
  await replaceFile('/tmp/l.tmp', '/tmp/l', { platform: 'linux', attempts: 5, delayMs: 0,
    rename: async () => { linuxCalls++; throw locked(); }, unlink: async () => {} });
} catch {}
check(missingCalls === 1 && linuxCalls === 1 && missingUnlinked === 1,
  'replaceFile does not retry non-Windows or non-transient errors');

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exitCode = failed ? 1 : 0;
