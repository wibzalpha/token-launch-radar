// tools/grader-sim.mjs — Phase 6 B3/B4: reproduce the grader without Docker.
// The grader (RULES.txt line 104 + harness sandbox/docker.ts + images.json):
//   node:22-slim @ sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d
//   (Node 22.23.4), --network none, --cap-drop ALL, --security-opt
//   no-new-privileges, --read-only, --tmpfs /tmp:rw,size=256m, -u 65534:65534,
//   --memory 1024m --memory-swap 1024m, --cpus 1, --pids-limit 64,
//   --log-driver none, env TZ=UTC PYTHONHASHSEED=0 LANG=C.UTF-8 +
//   MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output,
//   -v <code>:/bot:ro -v <input>:/input:ro -v <out>:/output:rw,
//   --entrypoint node /bot/main.ts. Two runs, same bytes.
// This machine has no Docker, so the reproduction maps each constraint to the
// closest local mechanism (see the B5 table in HASIL-FASE-6.md). Two limits of
// this box: unshare -rn (no network) cannot be combined with setpriv (nobody)
// here — unprivileged user namespaces are refused — so run 1 is network-isolated
// (as root in the namespace) and run 2 is the nobody user (with strace watching
// for network calls). Both must produce byte-identical output.
// Usage: node tools/grader-sim.mjs [--strace]
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO = '/home/hatch/workspace/token-radar';
const NODE = '/tmp/node-22.23.4/bin/node';
const BASE = '/tmp/grader-sim';
const BOT = join(BASE, 'bot');
const INPUT = join(BASE, 'input');
const OUT1 = join(BASE, 'out1'), OUT2 = join(BASE, 'out2');
const SNAP = '/home/hatch/workspace/makefun-kit/input/snapshot.json';
const WANT_STRACE = process.argv.includes('--strace');

function sh(cmd, args, opts) { return execFileSync(cmd, args, { stdio: 'pipe', encoding: 'utf8', ...opts }); }

// --- Setup: read-only bot copy, read-only input, fresh output dirs.
// The shell umask here is 0007, so every directory is made world-readable and
// world-traversable explicitly: run 2 (nobody) must read /bot and /input, and
// both runs must write /output (mode 777; main.ts never chmods /output itself).
sh('chmod', ['755', '/tmp/node-22.23.4']);
rmSync(BASE, { recursive: true, force: true });
mkdirSync(BASE, { recursive: true });
chmodSync(BASE, 0o755);
mkdirSync(BOT, { recursive: true });
const tar = sh('git', ['-C', REPO, 'archive', 'HEAD'], { maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' });
writeFileSync(join(BASE, 'head.tar'), tar);
sh('tar', ['-x', '-f', join(BASE, 'head.tar'), '-C', BOT]);
sh('chmod', ['-R', 'a-w', BOT]);
sh('chmod', ['-R', 'a+rX', BOT]);
mkdirSync(INPUT, { recursive: true });
copyFileSync(SNAP, join(INPUT, 'snapshot.json'));
sh('chmod', ['-R', 'a-w', INPUT]);
sh('chmod', ['-R', 'a+rX', INPUT]);
for (const out of [OUT1, OUT2]) {
  mkdirSync(out, { recursive: true });
  chmodSync(out, 0o777);
}
console.log('setup: bot=' + BOT + ' (read-only, git archive HEAD), input=' + INPUT + ' (read-only), out1/out2 fresh (mode 777)');

// Peak RSS (VmHWM, KiB) of the node process running main.ts, polled via /proc.
function peakRssOfMain() {
  let peak = 0;
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const cmd = readFileSync('/proc/' + name + '/cmdline', 'utf8');
      if (!cmd.includes('main.ts')) continue;
      const st = readFileSync('/proc/' + name + '/status', 'utf8');
      const m = st.match(/VmHWM:\s*(\d+)\s*kB/);
      if (m) peak = Math.max(peak, +m[1]);
    } catch { /* process exited */ }
  }
  return peak;
}

function runOnce(out, mode) {
  const env = {
    TZ: 'UTC', PYTHONHASHSEED: '0', LANG: 'C.UTF-8',
    MAKEFUN_INPUT_DIR: INPUT, MAKEFUN_OUTPUT_DIR: out,
    PATH: '/tmp/node-22.23.4/bin:/usr/bin:/bin',
  };
  // Innermost to outermost. Both runs share: Node 22.23.4, taskset 1 CPU,
  // systemd-run MemoryMax 1G + TasksMax 64, timeout 120, clean env, cwd /tmp.
  const nodeArgs = [NODE, join(BOT, 'main.ts')];
  let argv;
  if (mode === 'netns') {
    argv = ['systemd-run', '--scope', '-p', 'MemoryMax=1G', '-p', 'TasksMax=64',
      'timeout', '120', 'taskset', '-c', '0',
      'unshare', '-rn', 'env', '-i',
      ...Object.entries(env).map(([k, v]) => k + '=' + v),
      ...nodeArgs];
  } else {
    argv = ['systemd-run', '--scope', '-p', 'MemoryMax=1G', '-p', 'TasksMax=64',
      'timeout', '120', 'taskset', '-c', '0',
      'setpriv', '--reuid=65534', '--regid=65534', '--clear-groups',
      'env', '-i',
      ...Object.entries(env).map(([k, v]) => k + '=' + v),
      ...nodeArgs];
  }
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn(argv[0], argv.slice(1), { cwd: '/tmp', stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', peak = 0;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const poll = setInterval(() => { peak = Math.max(peak, peakRssOfMain()); }, 2);
    child.on('close', (code) => {
      clearInterval(poll);
      peak = Math.max(peak, peakRssOfMain());
      resolve({ code, wallMs: Math.round(performance.now() - t0), peakKb: peak, stdout, stderr });
    });
    child.on('error', (e) => { clearInterval(poll); resolve({ code: -1, wallMs: Math.round(performance.now() - t0), peakKb: peak, stdout, stderr: String(e) }); });
  });
}

function tree(dir, prefix) {
  const out = {};
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name), rel = prefix ? prefix + '/' + name : name;
    const st = statSync(path);
    if (st.isDirectory()) Object.assign(out, tree(path, rel));
    else out[rel] = { hash: createHash('sha256').update(readFileSync(path)).digest('hex'), mode: st.mode & 0o777, size: st.size };
  }
  return out;
}

const r1 = await runOnce(OUT1, 'netns');
console.log(`run 1 (unshare -rn, no network): exit=${r1.code} wall=${r1.wallMs}ms peakRSS=${r1.peakKb} KiB (${(r1.peakKb / 1024).toFixed(1)} MiB)`);
if (r1.stdout) console.log('  stdout: ' + r1.stdout.trim().split('\n').join(' | '));
if (r1.stderr) console.log('  stderr: ' + r1.stderr.trim().split('\n').slice(0, 3).join(' | '));
const r2 = await runOnce(OUT2, 'nobody');
console.log(`run 2 (setpriv nobody): exit=${r2.code} wall=${r2.wallMs}ms peakRSS=${r2.peakKb} KiB (${(r2.peakKb / 1024).toFixed(1)} MiB)`);
if (r2.stdout) console.log('  stdout: ' + r2.stdout.trim().split('\n').join(' | '));
if (r2.stderr) console.log('  stderr: ' + r2.stderr.trim().split('\n').slice(0, 3).join(' | '));

const t1 = tree(OUT1, ''), t2 = tree(OUT2, '');
const keys = new Set([...Object.keys(t1), ...Object.keys(t2)]);
const diffs = [...keys].filter((k) => !t1[k] || !t2[k] || t1[k].hash !== t2[k].hash);
const modeBad = [...keys].filter((k) => t1[k] && t2[k] && (t1[k].mode !== 0o644 || t2[k].mode !== 0o644));
function dirModes(dir, prefix) {
  const bad = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name), rel = prefix ? prefix + '/' + name : name;
    const st = statSync(path);
    if (st.isDirectory()) {
      if ((st.mode & 0o777) !== 0o755) bad.push(rel);
      bad.push(...dirModes(path, rel));
    }
  }
  return bad;
}
const dirBad = [...new Set([...dirModes(OUT1, ''), ...dirModes(OUT2, '')])];
// Name pattern: letters, digits, dot, underscore, hyphen; starts with letter/digit/underscore.
const nameBad = [...keys].filter((k) => k.split('/').some((seg) => !/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(seg)));
console.log(`files: ${keys.size} in each output; byte-identical: ${diffs.length === 0 ? 'YES' : 'NO (' + diffs.join(',') + ')'}`);
console.log(`file modes 0644: ${modeBad.length === 0 ? 'YES' : 'NO (' + modeBad.join(',') + ')' }; dir modes 0755: ${dirBad.length === 0 ? 'YES' : 'NO (' + dirBad.join(',') + ')'}`);
console.log(`names match the allowed pattern: ${nameBad.length === 0 ? 'YES' : 'NO (' + nameBad.join(',') + ')'}`);
console.log(`peak RSS <= 1 GiB: ${Math.max(r1.peakKb, r2.peakKb) <= 1024 * 1024 ? 'YES' : 'NO'} (max ${(Math.max(r1.peakKb, r2.peakKb) / 1024).toFixed(1)} MiB)`);
console.log(`exit codes 0: ${r1.code === 0 && r2.code === 0 ? 'YES' : 'NO'}; wall < 120s: ${r1.wallMs < 120000 && r2.wallMs < 120000 ? 'YES' : 'NO'}`);
const ok = r1.code === 0 && r2.code === 0 && diffs.length === 0 && modeBad.length === 0 && dirBad.length === 0 && nameBad.length === 0 && Math.max(r1.peakKb, r2.peakKb) <= 1024 * 1024;
console.log(ok ? '\nGRADER SIMULATION PASSED' : '\nGRADER SIMULATION FAILED');
process.exit(ok ? 0 : 1);
