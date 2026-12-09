import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOptions } from '../main.ts';
import { checkOutput } from '../src/artifacts.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const entry = join(project, 'main.ts'), sealed = join(project, 'inputs');
const run = (...args) => spawnSync(process.execPath, [entry, ...args], { cwd: project, encoding: 'utf8' });

test('CLI parses both flag syntaxes, environment precedence and errors', () => {
  assert.deepEqual(parseOptions(['--input=somewhere', '--preview'], { MAKEFUN_INPUT_DIR: 'ignored', MAKEFUN_OUTPUT_DIR: 'destination' }),
    { input: 'somewhere', output: 'destination', preview: true, help: false });
  assert.match(run('--help').stdout, /Usage/);
  for (const args of [['--unexpected'], ['--preview=true'], ['--preview', '--preview'], ['--output'], ['--output=']]) {
    assert.equal(run(...args).status, 1);
  }
});

test('submission creates grader-readable directories under a restrictive umask', t => {
  const work = resolve(project, '.work');
  mkdirSync(work, { recursive: true });
  const dir = mkdtempSync(join(work, 'build-permissions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'output');
  const monitor = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { sep } from 'node:path';
    const out = process.env.MAKEFUN_OUTPUT_DIR;
    const insideOutput = path => path === out || path.startsWith(out + sep);
    const { mkdirSync, mkdtempSync } = fs;
    if (process.platform !== 'win32') process.umask(0o077);
    fs.mkdtempSync = (prefix, ...options) => {
      assert(!insideOutput(prefix), 'mkdtemp creates a private directory in the grader output');
      return mkdtempSync(prefix, ...options);
    };
    fs.mkdirSync = (path, options) => {
      const result = mkdirSync(path, options);
      if (insideOutput(path)) {
        assert.equal(options?.mode, 0o755, path);
        if (process.platform !== 'win32') {
          assert.equal(process.umask(), 0o022, path);
          assert.equal(fs.statSync(path).mode & 0o777, 0o755, path);
        }
      }
      return result;
    };
    syncBuiltinESMExports();
  `;
  const built = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(monitor), entry], {
    cwd: project, encoding: 'utf8', env: { ...process.env, MAKEFUN_INPUT_DIR: sealed, MAKEFUN_OUTPUT_DIR: out },
  });
  assert.equal(built.status, 0, built.stderr || built.error?.message);
  assert.equal(checkOutput(out, true).totals.ranked, 176);
});

test('CLI builds staged output, recovers from failure and protects underlying paths', t => {
  const work = resolve(project, '.work');
  mkdirSync(work, { recursive: true });
  const dir = mkdtempSync(join(work, 'build-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'out'), fixture = join(dir, 'snapshot.json');
  mkdirSync(out);
  writeFileSync(join(out, 'keep.txt'), 'keep');
  const built = run('--input', sealed, '--output=' + out, '--preview');
  assert.equal(built.status, 0, built.stderr);
  const before = readFileSync(join(out, 'manifest.json'));
  writeFileSync(fixture, Buffer.from([255, 254]));
  const corrupt = run('--input', fixture, '--output', out, '--preview');
  assert.match(corrupt.stderr, /UTF-8 JSON/);
  assert.deepEqual(readFileSync(join(out, 'manifest.json')), before);
  const intoSource = run('--input', sealed, '--output', join(project, 'dashboard', 'unsafe'), '--preview');
  assert.match(intoSource.stderr, /protected/);
  const throughJunction = join(dir, 'junction');
  let canLink = true;
  try { symlinkSync(sealed, throughJunction, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
    canLink = false;
    t.diagnostic('The host denied junction creation. Realpath protection is exercised for normal paths.');
  }
  if (canLink) assert.match(run('--input', sealed, '--output', throughJunction, '--preview').stderr, /protected/);
  assert.match(run('--input', sealed, '--output', resolve(project, '..'), '--preview').stderr, /protected/);
  const staleDir = join(out, 'screenshots');
  mkdirSync(staleDir);
  writeFileSync(join(staleDir, 'old.png'), '');
  writeFileSync(join(out, 'dossier.json'), 'old');
  if (canLink) {
    const oldAudit = readFileSync(join(out, 'audit.json'));
    rmSync(join(out, 'audit.json'));
    symlinkSync(sealed, join(out, 'audit.json'), process.platform === 'win32' ? 'junction' : 'dir');
    const failed = run('--input', sealed, '--output', out, '--preview');
    assert.match(failed.stderr, /junction or symlink/);
    assert.deepEqual(readFileSync(join(out, 'manifest.json')), before);
    rmSync(join(out, 'audit.json'));
    writeFileSync(join(out, 'audit.json'), oldAudit);
  }
  const isolated = join(dir, 'isolated');
  mkdirSync(isolated);
  for (const name of ['package.json', 'main.ts', 'dashboard', 'inputs', 'src', 'vendor']) {
    cpSync(join(project, name), join(isolated, name), { recursive: true });
  }
  const midway = spawnSync(process.execPath, [join(isolated, 'main.ts'), '--input', sealed, '--output', out],
    { cwd: isolated, encoding: 'utf8' });
  assert.equal(midway.status, 1);
  assert.match(midway.stderr, /screenshots/);
  assert.deepEqual(readFileSync(join(out, 'manifest.json')), before);
  const summary = JSON.parse(execFileSync(process.execPath, [entry, '--preview'], { cwd: project,
    env: { ...process.env, MAKEFUN_INPUT_DIR: sealed, MAKEFUN_OUTPUT_DIR: out }, encoding: 'utf8' }));
  assert.equal(summary.ranked, 176);
  assert.deepEqual(readFileSync(join(out, 'manifest.json')), before);
  assert.equal(readFileSync(join(out, 'keep.txt'), 'utf8'), 'keep');
  assert.equal(existsSync(staleDir), false);
  assert.equal(existsSync(join(out, 'dossier.json')), false);
  assert.equal(checkOutput(out).totals.ranked, 176);
});
