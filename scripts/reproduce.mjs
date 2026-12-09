import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import os from 'node:os';
import { checkOutput, inventory } from '../src/artifacts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const outputFile = resolve(process.argv[2] ?? '.work/reproduction.json');
const base = join(root, '.work');
mkdirSync(base, { recursive: true });
const test = mkdtempSync(join(base, 'clean-release-'));
const checkout = join(test, 'checkout');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const archive = join(test, 'commit.tar');
execFileSync('git', ['archive', '--format=tar', '--output', archive, commit], { cwd: root });
mkdirSync(checkout);
execFileSync('tar', ['-xf', archive, '-C', checkout]);
const cli = join(checkout, 'main.ts');
const safe = ['--permission', '--allow-fs-read=' + checkout, '--allow-fs-write=' + checkout];
const denied = process.argv[3];
if (denied) {
  const script = "try { require('node:fs').readFileSync(process.argv[1]); process.exit(2); } catch (error) { if (error.code !== 'ERR_ACCESS_DENIED') throw error; }";
  execFileSync(process.execPath, [...safe, '-e', script, resolve(denied)], { cwd: checkout });
}
const runs = [];
for (const name of ['first', 'second']) {
  const start = performance.now();
  const args = [...safe, cli, '--input', 'inputs', '--output', name];
  const stdout = execFileSync(process.execPath, args, { cwd: checkout, encoding: 'utf8' });
  const path = join(checkout, name);
  const manifest = checkOutput(path);
  runs.push({ name, command: [process.execPath, ...args], milliseconds: Math.round(performance.now() - start),
    summary: JSON.parse(stdout), hashes: inventory(path), dossier: manifest.assets.find(a => a.path === 'dossier.json').sha256 });
}
assert.deepEqual(runs[0].hashes, runs[1].hashes);
assert.deepEqual(readFileSync(join(checkout, 'first/manifest.json')), readFileSync(join(checkout, 'second/manifest.json')));
const result = { commit, platform: os.type() + ' ' + os.release(), node: process.version,
  mode: 'git archive with Node filesystem permissions', referencePathDenied: Boolean(denied), runs };
writeFileSync(outputFile, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ commit, node: result.node, files: runs[0].hashes.length,
  milliseconds: runs.map(run => run.milliseconds), dossier: runs[0].dossier, referencePathDenied: result.referencePathDenied }));