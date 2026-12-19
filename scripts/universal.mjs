// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Universal harness installer CLI: scan, install, uninstall, doctor --all.
import {
  makeContext, scanHarnesses, formatScan, executeInstall, executeUninstall,
  executeDoctorAll, executeSystemInstall,
} from './harnesses.mjs';

const USAGE = `Shadow universal installer
  shadow scan                     list detected harnesses, config paths and status
  shadow install --all            install into every detected Tier 1/2 harness
  shadow install <harness...>     install into named harnesses (for example: cursor zed)
  shadow install --dry-run        show files/keys that would change, write nothing
  shadow install --system         install only the shadow launcher into a system bin dir
  shadow uninstall --all          remove only Shadow entries and skill links it created
  shadow doctor --all             verify every detected harness with a fix line per issue
`;

function parseArgs(argv) {
  const opts = { all: false, dryRun: false, system: false, help: false, ids: [], unknown: [] };
  for (const a of argv) {
    if (a === '--all') opts.all = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--system') opts.system = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a.startsWith('-')) opts.unknown.push(a);
    else opts.ids.push(a);
  }
  return opts;
}

export async function runUniversal(cmd, argv = [], { out = process.stdout, c = makeContext() } = {}) {
  const say = line => out.write(`${line}\n`);
  const opts = parseArgs(argv);
  if (opts.help) { out.write(USAGE); return 0; }
  if (opts.unknown.length) {
    say(`✗ unknown option(s): ${opts.unknown.join(' ')}`);
    out.write(USAGE);
    return 1;
  }
  if (cmd === 'scan') {
    if (opts.ids.length) {
      say(`✗ shadow scan takes no harness names; run shadow scan to list detected harnesses.`);
      return 1;
    }
    const results = scanHarnesses({ c });
    out.write(formatScan(results, { c }));
    return 0;
  }
  if (cmd === 'install') {
    if (opts.system) {
      if (opts.ids.length || opts.all) {
        say('✗ --system installs only the shadow launcher and cannot be combined with --all or harness names.');
        return 1;
      }
      return executeSystemInstall({ dryRun: opts.dryRun, c, out }).exitCode;
    }
    const r = executeInstall({ ids: opts.ids, all: opts.all, dryRun: opts.dryRun, c, out });
    return r.exitCode;
  }
  if (cmd === 'uninstall') {
    if (opts.system) {
      say('✗ --system is only for installing the launcher; no system launcher was removed.');
      return 1;
    }
    if (!opts.all && !opts.ids.length) {
      say('✗ shadow uninstall requires --all or harness names (for example: shadow uninstall --all).');
      return 1;
    }
    const r = executeUninstall({ ids: opts.ids, all: opts.all, dryRun: opts.dryRun, c, out });
    return r.exitCode;
  }
  if (cmd === 'doctor') {
    if (opts.ids.length) {
      say('✗ shadow doctor --all takes no harness names; run shadow doctor --all to check every detected harness.');
      return 1;
    }
    return executeDoctorAll({ c, out }).exitCode;
  }
  say(`✗ unknown universal command: ${cmd}`);
  out.write(USAGE);
  return 1;
}
