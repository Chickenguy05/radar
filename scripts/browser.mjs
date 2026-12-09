import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const output = resolve(process.argv[2] ?? 'out');
const save = resolve(process.argv[3] ?? '.work/browser');
const reference = process.argv.includes('--reference');
const chrome = process.env.RADAR_CHROME ?? (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome');
const pageUrl = pathToFileURL(join(output, 'dashboard/index.html')).href;
const rows = JSON.parse(readFileSync(join(output, 'board.json'))).rows;
mkdirSync(resolve('.work'), { recursive: true });
const temp = mkdtempSync(resolve('.work/radar-browser-'));
mkdirSync(save, { recursive: true });
const browser = spawn(chrome, ['--headless=new', '--no-sandbox', '--remote-debugging-pipe', '--no-first-run',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost', '--user-data-dir=' + join(temp, 'profile'), 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
const events = [], errors = [], remote = [], pending = new Map();
let serial = 0, buffer = '', sessionId;
browser.on('error', error => errors.push(error.message));
browser.stdio[4].setEncoding('utf8').on('data', data => {
  buffer += data;
  let stop;
  while ((stop = buffer.indexOf('\0')) !== -1) {
    const entry = JSON.parse(buffer.slice(0, stop));
    buffer = buffer.slice(stop + 1);
    if (entry.id && pending.has(entry.id)) {
      pending.get(entry.id)(entry);
      pending.delete(entry.id);
    } else if (entry.method) {
      events.push(entry);
      if (entry.method === 'Runtime.exceptionThrown') errors.push(entry.params.exceptionDetails.text);
      if (entry.method === 'Log.entryAdded' && entry.params.entry.level === 'error') errors.push(entry.params.entry.text);
      const url = entry.params?.request?.url;
      if (entry.method === 'Network.requestWillBeSent' && /^(https?|wss?):/.test(url ?? '')) remote.push(url);
    }
  }
});
function rpc(method, params = {}, target = sessionId) {
  const id = ++serial;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error('Chrome did not complete ' + method + '\n' + errors.join('\n')));
    }, 12000);
    pending.set(id, packet => {
      clearTimeout(timer);
      if (packet.error) reject(Error(method + ': ' + packet.error.message));
      else resolve(packet.result);
    });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId: target ?? undefined }) + '\0');
  });
}
async function js(expression) {
  const response = await rpc('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? expression);
  return response.result.value;
}
const el = css => 'document.querySelector(' + JSON.stringify(css) + ')';
const content = css => js(el(css) + '?.textContent');
const click = css => js(el(css) + '.click()');
async function when(expression) {
  for (let i = 0; i < 120; i++) {
    if (await js(expression)) return;
    await pause(50);
  }
  throw Error('Page did not reach ' + expression + ': ' + await content('main'));
}
const css = selector => when(el(selector) + ' !== null');
async function input(selector, value) {
  await js(`(() => { const x = ${el(selector)}; x.value = ${JSON.stringify(value)};
    x.dispatchEvent(new Event('input', { bubbles: true }));
    x.dispatchEvent(new Event('change', { bubbles: true })); })()`);
}
async function go(hash, selector) {
  await js('(async () => { const target = ' + JSON.stringify('#' + hash) + '; if (location.hash !== target) { const next = new Promise(ok => addEventListener("hashchange", ok, {once:true})); location.hash = target; await next; } })()');
  await css(selector);
}
async function open(url) {
  await rpc('Page.navigate', { url });
  await when('location.href === ' + JSON.stringify(url) + ' && document.readyState === "complete"');
}
function view(width, height) {
  return rpc('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
}
async function screenshot(name) {
  await js('window.scrollTo(0,0)');
  await rpc('Runtime.evaluate', { expression: 'new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))', awaitPromise: true });
  const capture = await rpc('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(save, name), Buffer.from(capture.data, 'base64'));
}
const select = slug => '[data-compare="' + slug + '"]';
const top = rows[0];
const pair = [top.slug, 'loopscale-lending'];
const ready = () => when(el('#verification') + '?.textContent.includes("matched")');
const backHome = () => go('board', '#q');
const screenRoutes = [
  ['rankings', 'board', '#q', ['.intro', '.proof', '.settings', '.filters', '#results', '.board table']],
  ['detail', 'detail/' + top.slug, '.plan', ['.intro', '.stats', '.stats + section', '.detail-grid', '.plan']],
  ['compare', 'compare', '#pair-results', ['h1', '.detail-grid', 'main > .panel', '.settings', '#pair-results']],
  ['ledger', 'audit', '#audit-q', ['h1', '.group-cards', 'main > .panel', '#audit-results', '#audit-results table']],
  ['evidence', 'method', 'main table', ['h1', 'main > .panel', 'main > .panel:nth-of-type(2)', 'main table', 'main details']]
];
async function measure(regions) {
  return js(`(() => ({ viewport:[innerWidth,innerHeight], scrollWidth:document.documentElement.scrollWidth,
    pageTitle: document.querySelector('h1')?.textContent,
    regions: Object.fromEntries(${JSON.stringify(['header', 'nav', ...regions])}.map(key => {
      const item = document.querySelector(key), r = item?.getBoundingClientRect();
      return [key, r ? { rect: [r.x, r.y, r.width, r.height],
        text: item.textContent.trim().replace(/\s+/g,' ').slice(0,140),
        color: getComputedStyle(item).color, font: getComputedStyle(item).fontFamily } : null];
    })) }))()`);
}
async function setupPair() {
  await backHome();
  for (const [i, slug] of pair.entries()) {
    if (i) await input('#q', slug);
    await css(select(slug));
    await click(select(slug));
  }
  await click('[data-action=reset]');
  await js('document.activeElement.blur()');
}
async function capturePair() {
  const measures = {};
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await view(width, height);
    for (const [name, route, selector, regions] of screenRoutes) {
      await go(route, selector);
      if (name === 'evidence') assert.match(await content('h1'), /Valuation evidence/);
      const label = width + '-' + name;
      measures[label] = await measure(regions);
      assert.equal(measures[label].pageTitle?.length > 0, true);
      assert.ok(measures[label].scrollWidth <= width, name + ' caused page-level overflow');
      await screenshot(label + '.png');
    }
  }
  await view(1440, 900);
  writeFileSync(join(save, 'geometry.json'), JSON.stringify(measures, null, 2));
}
const slug = row => 'detail/' + encodeURIComponent(row.slug);
async function compareEconomics() {
  await go('compare', '#pair-results');
  assert.match(await content('main'), /No reversal|order reverses/);
  const before = await content('#pair-results');
  assert.match(before, /Principal.*Break-even.*Net/);
  await input('[data-input=hourly]', '40');
  assert.notEqual(await content('#pair-results'), before);
  await click('[data-action=scenario-reset]');
  assert.equal(await content('#pair-results'), before);
}
async function downloadCsv() {
  const dir = mkdtempSync(join(temp, 'downloads-'));
  await rpc('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir }, null);
  await click('[data-action=csv]');
  const file = join(dir, 'token-launch-radar.csv');
  for (let i = 0; i < 100 && !existsSync(file); i++) await pause(30);
  return readFileSync(file, 'utf8');
}
async function testCsvEscaping() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const input = join(temp, 'escape.json'), target = join(temp, 'escape');
  const name = '=HYPERLINK("<img src=x onerror=alert(1)>","read, me")';
  writeFileSync(input, JSON.stringify({ as_of: '2026-11-14', source: 'Escape fixture', floor_usd: 50000000,
    watchlist: [], protocols: [{ slug: 'csv-escaping', name, tvl_usd: 12000, chains: [], category: 'Lending' }] }));
  execFileSync(process.execPath, [join(root, 'main.ts'), '--input', input, '--output', target, '--preview']);
  await open(pathToFileURL(join(target, 'dashboard/index.html')).href);
  await ready();
  assert.equal(await content('tbody a b'), name);
  assert.equal(await js('document.querySelector("tbody img") === null'), true);
  const csv = await downloadCsv();
  assert.ok(csv.includes('"' + "'" + name.replaceAll('"', '""') + '"'));
}
async function testTampering() {
  const wrong = join(temp, 'modified');
  cpSync(output, wrong, { recursive: true });
  const dataFile = join(wrong, 'data.js');
  const data = readFileSync(dataFile, 'utf8');
  const payload = JSON.parse(data.replace(/^globalThis\.RADAR_INPUT = /, '').trim().slice(0, -1));
  payload.expected.board[0][2] += 1;
  writeFileSync(dataFile, 'globalThis.RADAR_INPUT = ' + JSON.stringify(payload) + ';\n');
  const url = pathToFileURL(join(wrong, 'dashboard/index.html')).href;
  await open(url);
  await when(el('#verification') + '?.textContent === "Verification failed"');
  assert.match(await content('main'), /sentora-curator/);
  writeFileSync(dataFile, data);
  const evidenceFile = join(wrong, 'evidence.js');
  const evidence = readFileSync(evidenceFile, 'utf8');
  const object = reference ? 'RadarSources' : 'RADAR_EVIDENCE.sources';
  writeFileSync(evidenceFile, evidence + '\n' + object + '["sentora-curator"].url += "?edited";\n');
  await open(url + '?evidence');
  await when(el('#verification') + '?.textContent === "Verification failed"');
  assert.match(await content('main'), /Content|evidence/i);
}
try {
  const version = await rpc('Browser.getVersion');
  const { targetInfos } = await rpc('Target.getTargets');
  ({ sessionId } = await rpc('Target.attachToTarget', { targetId: targetInfos.find(t => t.type === 'page').targetId, flatten: true }));
  await Promise.all(['Page', 'Runtime', 'Log', 'Network'].map(domain => rpc(domain + '.enable')));
  await rpc('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });
  await view(1440, 900);
  await open(pageUrl);
  await ready();
  assert.equal(await js('document.querySelectorAll("tbody tr").length'), 15);
  assert.equal(await content('#counts'), rows.length + ' of ' + rows.length + ' protocols');
  await screenshot('1-board.png');
  await click('[data-action=next]');
  assert.match(await content('.pages'), /Page 2 of/);
  await click('[data-action=prev]');
  assert.equal(await content('tbody tr td'), '1');
  await go(slug(top), '.plan');
  assert.equal(await content('h1'), top.name);
  assert.match(await content('.stats'), /\$107,119,777/);
  assert.match(await content('#scenario-results'), /\$19.92/);
  await screenshot('2-detail.png');
  await click('details.panel summary');
  assert.equal(JSON.parse(await content('details pre')).slug, top.slug);
  await click('[data-case=base]');
  await input('[data-input=reward]', '28');
  assert.match(await content('#scenario-results'), /\$8.08 net/);
  await click('[data-case=stress]');
  assert.match(await content('#scenario-results'), /-\$27.92 net/);
  await backHome();
  await input('[data-filter=chain]', 'Solana');
  await input('[data-filter=maxMinutes]', '35');
  await input('[data-filter=maxCost]', '35');
  await click('[data-case=base]');
  await click('[data-sort=net]');
  assert.match(await content('tbody tr:first-child'), /Loopscale/);
  assert.equal(await content('#counts'), '26 of 176 protocols');
  await screenshot('3-filtered.png');
  const csv = await downloadCsv();
  assert.match(csv, /break_even_usd.*net_usd/);
  assert.equal(csv.split('\r\n').length, 27);
  assert.match(csv.split('\r\n')[1], /"loopscale-lending"/);
  await input('[data-input=gas]', '10');
  assert.doesNotMatch(await content('tbody'), /Loopscale Lending/);
  await input('#q', 'loopscale-lending');
  assert.match(await content('#results'), /No protocols match/);
  await click('[data-action=reset]');
  await click('[data-action=scenario-reset]');
  await click('[data-filter=watch]');
  assert.match(await content('#counts'), /^40 of/);
  await click('[data-filter=watch]');
  await js(el('[data-save]') + '.focus()');
  for (const type of ['keyDown', 'keyUp']) {
    await rpc('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32,
      text: type === 'keyDown' ? ' ' : undefined });
  }
  assert.equal(await js(el('[data-save]') + '.getAttribute("aria-pressed")'), 'true');
  await rpc('Page.reload');
  await ready();
  await click('[data-filter=saved]');
  assert.match(await content('#counts'), /^1 of/);
  await click('[data-save]');
  assert.match(await content('#results'), /No protocols match/);
  await click('[data-filter=saved]');
  await setupPair();
  await compareEconomics();
  await capturePair();
  await go('audit', '#audit-q');
  await input('#audit-q', 'wbtc');
  assert.match(await content('#audit-results'), /Wrapped asset/);
  await click('[data-action=audit-reset]');
  await click('[data-state="Wrapped asset"]');
  assert.match(await content('#audit-results'), /^16 matches/);
  await go('method', 'main table');
  assert.match(await content('main'), /Placebo: tracking age/);
  await go('detail/usdd', '.plan');
  assert.match(await content('#scenario-results'), /Principal exposed\$0.00/);
  assert.match(await content('main'), /scope conflict/i);
  await go('detail/veda', '.plan');
  assert.match(await content('main'), /exact deployment/i);
  await open(pageUrl + '#detail/' + encodeURIComponent(top.slug));
  await ready();
  assert.equal(await content('h1'), top.name);
  await backHome();
  await js('history.back()');
  await css('.plan');
  const visited = await js(`(async () => {
    const entries = ${JSON.stringify(rows.map(row => [row.slug, row.name]))};
    let count = 0;
    for (const [slug,name] of entries) {
      const target = '#detail/' + encodeURIComponent(slug);
      if (location.hash !== target) {
        const changed = new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
        location.hash = target;
        await changed;
      }
      if (document.querySelector('h1')?.textContent === name && document.querySelector('.plan li')) count++;
    }
    return count;
  })()`);
  assert.equal(visited, rows.length);
  await testTampering();
  if (!reference) await testCsvEscaping();
  assert.deepEqual(errors, []);
  assert.deepEqual(remote, []);
  const result = { chrome: version.product, node: process.version, visited, remote, errors,
    flows: { rankings: true, detail: true, compare: true, ledger: true, evidence: true, savedFiltersExport: true },
    filteredCount: 26, sentora: { breakEven: 19.92, positive: 8.08, stress: -27.92 },
    tamper: { numeric: true, evidence: true }, csvEscape: !reference, offline: true };
  writeFileSync(join(save, 'browser.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  browser.stdio[3].end();
  browser.kill();
  await Promise.race([new Promise(resolve => browser.once('close', resolve)), pause(800)]);
  try { rmSync(temp, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }); } catch {}
}