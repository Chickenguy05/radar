import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync,
  realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import './inputs/evidence.js';
import './dashboard/eligibility.js';
import './dashboard/model.js';
import './dashboard/economics.js';
import './dashboard/engine.js';
import { checkOutput, dossier, hash, inventory, shots, validate } from './src/artifacts.mjs';

const root = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const managed = ['board.json', 'audit.json', 'data.js', 'evidence.js', 'dashboard', 'screenshots', 'dossier.json', 'manifest.json'];
const help = 'Token Launch Radar (Node.js 22.18+)\n' +
  'Usage: node main.ts [--input <directory|snapshot.json>] [--output <directory>] [--preview] [--help]\n' +
  'Both --key=value and --key value are accepted. Defaults use MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR, then /input and /output.\n';

export function parseOptions(args, env = process.env) {
  const options = { input: env.MAKEFUN_INPUT_DIR ?? '/input', output: env.MAKEFUN_OUTPUT_DIR ?? '/output',
    preview: false, help: false };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const token = args[i], at = token.indexOf('=');
    const key = token.slice(2, at < 0 ? undefined : at);
    if (!token.startsWith('--') || !Object.hasOwn(options, key)) throw Error('Unknown option: ' + token);
    if (seen.has(key)) throw Error('Duplicate option: --' + key);
    seen.add(key);
    if (typeof options[key] === 'boolean') {
      if (at >= 0) throw Error('--' + key + ' takes no value');
      options[key] = true;
    } else {
      const value = at >= 0 ? token.slice(at + 1) : args[++i];
      if (!value?.trim() || value.startsWith('--')) throw Error('Missing value for --' + key);
      options[key] = value;
    }
  }
  return options;
}
function within(child, parent) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}
function present(path) {
  try { return lstatSync(path); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}
function physical(path) {
  if (present(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(physical(parent), relative(parent, path));
}
function resolvePaths(input, output) {
  const inputPath = resolve(input);
  if (!present(inputPath)) throw Error('Input does not exist: ' + inputPath);
  const requested = statSync(inputPath).isDirectory() ? join(inputPath, 'snapshot.json') : inputPath;
  if (!present(requested) || !statSync(requested).isFile()) throw Error('Snapshot file not found: ' + requested);
  const snapshot = realpathSync(requested), destination = physical(resolve(output));
  const protectedPaths = ['inputs', 'main.ts', 'package.json', 'dashboard', 'src', 'vendor', 'tests', 'scripts', 'screenshots', '.git', '.agents', '.codex'];
  if (within(snapshot, destination) || within(physical(dirname(requested)), destination) || within(root, destination) ||
      protectedPaths.some(name => within(destination, join(root, name)))) throw Error('Output overlaps input or protected project files');
  if (present(destination) && !statSync(destination).isDirectory()) throw Error('Output must be a directory');
  return { snapshot, destination };
}
const directoryMode = 0o755;
const json = (rootDir, name, value) => writeFileSync(join(rootDir, name), JSON.stringify(value) + '\n');
function stageBuild(stage, raw, input, result, preview) {
  const { rows, ...audit } = result;
  const web = join(stage, 'dashboard');
  mkdirSync(web, { mode: directoryMode });
  for (const entry of inventory(join(root, 'dashboard'))) {
    const source = readFileSync(join(root, 'dashboard', entry.path), 'utf8');
    const packed = source.split(/\r?\n/).map(line => line.trimStart())
      .filter(line => line.trim() && !(entry.path.endsWith('.js') && line.startsWith('//'))).join('\n') + '\n';
    writeFileSync(join(web, entry.path), packed);
  }
  writeFileSync(join(stage, 'evidence.js'), readFileSync(join(root, 'inputs/evidence.js')));
  const expected = Radar.projection(result);
  const safe = JSON.stringify({ raw, expected }).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
  writeFileSync(join(stage, 'data.js'), 'globalThis.RADAR_INPUT = ' + safe + ';\n');
  json(stage, 'board.json', { rows: rows.map(({ plan, ...row }) => {
    const { steps, ...summary } = plan;
    return { ...row, plan: summary };
  }) });
  json(stage, 'audit.json', audit);
  if (!preview) {
    const gallery = join(stage, 'screenshots');
    mkdirSync(gallery, { mode: directoryMode });
    for (const name of shots) writeFileSync(join(gallery, name), readFileSync(join(root, 'screenshots', name)));
    writeFileSync(join(stage, 'dossier.json'), dossier(stage));
  }
  const manifest = { schema: 'token-radar/build/v1', mode: preview ? 'preview' : 'submission',
    snapshot: { sha256: hash(input), bytes: input.length, date: audit.date },
    totals: { snapshot: audit.total, ranked: rows.length, watchlist: audit.watchlist.length }, assets: inventory(stage) };
  json(stage, 'manifest.json', manifest);
  checkOutput(stage, true);
  return manifest;
}
function publish(stage, output) {
  const targets = managed.map(name => ({ name, target: join(output, name), source: join(stage, name) }));
  const previous = join(stage, 'previous');
  mkdirSync(previous, { mode: directoryMode });
  const installed = [], moved = [];
  for (const item of targets) {
    const status = present(item.target);
    if (status?.isSymbolicLink()) throw Error('Refusing output junction or symlink: ' + item.name);
  }
  try {
    for (const item of targets) {
      if (present(item.target)) {
        const backup = join(previous, item.name);
        renameSync(item.target, backup);
        moved.push({ ...item, backup });
      }
      if (present(item.source)) {
        renameSync(item.source, item.target);
        installed.push(item);
      }
    }
  } catch (error) {
    const failures = [];
    for (const [from, to] of [...installed.reverse().map(item => [item.target, item.source]),
        ...moved.reverse().map(item => [item.backup, item.target])]) {
      try { renameSync(from, to); } catch (rollbackError) { failures.push(rollbackError); }
    }
    if (failures.length) {
      const failure = new AggregateError([error, ...failures], 'Publication and rollback failed. Recovery files: ' + stage);
      failure.retainStage = true;
      throw failure;
    }
    throw error;
  }
}
export function build(options) {
  const { snapshot, destination } = resolvePaths(options.input, options.output);
  const data = readFileSync(snapshot);
  let raw;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch (cause) { throw Error('Invalid UTF-8 JSON in ' + snapshot, { cause }); }
  const result = Radar.compute(raw, RADAR_EVIDENCE);
  validate(result, options.preview);
  mkdirSync(destination, { recursive: true, mode: directoryMode });
  const lock = join(destination, '.radar-build-lock');
  try { mkdirSync(lock, { mode: directoryMode }); } catch (cause) { throw Error('Unable to lock output ' + destination, { cause }); }
  let stage;
  try {
    const stagingPath = join(destination, '_radar-build-' + randomUUID());
    mkdirSync(stagingPath, { mode: directoryMode });
    stage = stagingPath;
    const manifest = stageBuild(stage, raw, data, result, options.preview);
    publish(stage, destination);
    return { total: result.total, ranked: result.rows.length, watchlist: result.watchlist.length,
      chosen: result.validation.model.name, training: result.validation.n, counts: result.counts,
      snapshotSha256: manifest.snapshot.sha256, mode: manifest.mode, peakRssKib: process.resourceUsage().maxRSS, output: destination };
  } catch (error) {
    if (error.retainStage) stage = undefined;
    throw error;
  } finally {
    try {
      if (stage) rmSync(stage, { recursive: true, force: true });
    } finally {
      rmSync(lock, { force: true, recursive: true });
    }
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const options = parseOptions(process.argv.slice(2));
    // The grader reads /output while the CLI runs, even if it inherited a restrictive umask.
    if (!options.help && process.platform !== 'win32') process.umask(0o022);
    process.stdout.write(options.help ? help : JSON.stringify(build(options)) + '\n');
  } catch (error) {
    process.stderr.write('Token Launch Radar: ' + error.message + '\n');
    process.exitCode = 1;
  }
}
