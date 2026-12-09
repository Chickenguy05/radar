import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

export const shots = ['1-board.png', '2-detail.png', '3-filtered.png'];
export const caps = { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 } };
export const hash = data => createHash('sha256').update(data).digest('hex');
export function inventory(root, prefix = '', allowed = null) {
  const names = readdirSync(join(root, prefix), { withFileTypes: true })
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return names.filter(entry => !allowed || allowed.has(entry.name)).flatMap(entry => {
    const file = prefix + entry.name;
    if (entry.isDirectory()) return inventory(root, file + '/');
    if (!entry.isFile()) throw Error('Unexpected artifact type: ' + file);
    const data = readFileSync(join(root, file));
    return [{ path: file, bytes: data.length, sha256: hash(data) }];
  });
}
export function dossier(root) {
  const data = Buffer.from(buildDossier(root, caps));
  if (data.length > 1572864 || JSON.parse(data.toString()).text.includes('[Cut at ')) {
    throw Error('Dossier exceeds the competition limits');
  }
  return data;
}
export function validate(result, isPreview = false) {
  const { rows, ledger, watchlist } = result;
  if (rows.length > 4000 || (!isPreview && rows.length < 100)) throw Error('Board requires 100 to 4000 rows');
  const slugs = new Set(rows.map(r => r.slug)), ledgerSlugs = new Set(ledger.map(l => l.slug));
  if (slugs.size !== rows.length || ledgerSlugs.size !== ledger.length || watchlist.some(s => !slugs.has(s))) {
    throw Error('Ledger, board or watchlist coverage is inconsistent');
  }
  for (const [i, row] of rows.entries()) {
    if (!ledgerSlugs.has(row.slug) || !row.name || row.rank !== i + 1 ||
        !Number.isSafeInteger(row.value) || row.value < 1 || row.value > 1e14 || row.implied_value_usd !== row.value ||
        (i && row.value > rows[i - 1].value) || row.farm_steps.length < 3 || row.farm_steps.length > 12 ||
        row.farm_steps.some(text => text.trim().length < 20 || text.trim().length > 600)) {
      throw Error('Invalid board row at ' + row.slug);
    }
  }
  if (!isPreview && new Set(rows.map(r => r.value)).size < 2) throw Error('Board valuation must vary');
}
export function checkOutput(root, prepared = false) {
  const read = name => JSON.parse(readFileSync(join(root, name), 'utf8'));
  const manifest = read('manifest.json'), board = read('board.json'), audit = read('audit.json');
  const preview = manifest.mode === 'preview';
  if (manifest.schema !== 'token-radar/build/v1' || !['preview', 'submission'].includes(manifest.mode)) {
    throw Error('Unexpected manifest schema or mode');
  }
  const prefixes = new Set([...manifest.assets.map(a => a.path.split('/')[0])]);
  const actual = inventory(root, '', prepared ? null : prefixes).filter(a => a.path !== 'manifest.json');
  if (JSON.stringify(actual) !== JSON.stringify(manifest.assets)) throw Error('Manifest asset mismatch');
  validate({ ...audit, ...board }, preview);
  if (manifest.totals.snapshot !== audit.ledger.length || manifest.totals.ranked !== board.rows.length ||
      manifest.totals.watchlist !== audit.watchlist.length) throw Error('Manifest totals mismatch');
  if (!preview) {
    for (const name of shots) {
      const png = readFileSync(join(root, 'screenshots', name));
      if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== 1440 ||
          png.readUInt32BE(20) !== 900 || png.length > caps.screenshots.max_bytes) throw Error('Invalid PNG: ' + name);
    }
    const stored = readFileSync(join(root, 'dossier.json'));
    if (!dossier(root).equals(stored)) throw Error('Dossier does not match dashboard and screenshots');
  }
  if (statSync(join(root, 'board.json')).size > 8 * 1024 * 1024) throw Error('Board exceeds 8 MiB');
  return manifest;
}