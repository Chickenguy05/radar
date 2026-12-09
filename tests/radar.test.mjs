import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../main.ts';

const row = (slug, extra = {}) => ({ slug, name: slug, category: 'Lending', chains: ['Ethereum'], tvl_usd: 100000, ...extra });
const snapshot = (protocols, watchlist = []) => ({ as_of: '2026-11-14', floor_usd: 50_000_000, protocols, watchlist, source: 'fixture' });
const sealed = () => JSON.parse(readFileSync(new URL('../inputs/snapshot.json', import.meta.url)));

test('candidate, watchlist conflict, absent data and overlapping CoinGecko family', () => {
  const raw = snapshot([
    row('source-less', { mcap_usd: 0, symbol: '', change_7d: null }),
    row('wrapped', { name: 'Wrapped Test', mcap_usd: 30, gecko_id: 'shared', symbol: 'W' }),
    row('aave-first', { name: 'Aave First', gecko_id: 'shared', mcap_usd: 20 }),
    row('aave-sibling', { name: 'Aave Sibling' }),
    row('unknown-ticker', { symbol: 'XYZ', listed_at: '2026-02-30' }),
    row('share-v2', { name: 'Share V2', category: 'Liquid Staking' })
  ], ['wrapped']);
  const result = Radar.compute(raw, RADAR_EVIDENCE);
  const ledger = Object.fromEntries(result.ledger.map(p => [p.slug, p]));
  assert.deepEqual(result.rows.map(p => p.slug).sort(), ['source-less', 'wrapped']);
  assert.equal(ledger['source-less'].state, 'Candidate');
  assert.ok(ledger['source-less'].flags.includes('Reported cap is zero'));
  assert.equal(ledger['wrapped'].state, 'Wrapped asset');
  assert.ok(ledger['wrapped'].flags.includes('Watchlist conflict'));
  assert.equal(ledger['aave-sibling'].state, 'Family review');
  assert.equal(ledger['aave-first'].family, ledger['wrapped'].family);
  assert.equal(ledger['unknown-ticker'].state, 'Ambiguous ticker only');
  assert.ok(ledger['unknown-ticker'].flags.includes('Tracking age missing'));
  assert.equal(ledger['share-v2'].state, 'Staking product');
  assert.throws(() => Screening.normalize(snapshot([row('dup'), row('dup')])), /Duplicate/);
  assert.throws(() => Screening.normalize(snapshot([row('dup')], ['unlisted'])), /Watchlist/);
});

test('small priced sample responds to TVL and peer-cap perturbations', () => {
  const candidates = [row('subject', { tvl_usd: 500_000 })];
  const peers = [1, 2, 3, 4, 5].map(i => row('peer-' + i,
    { tvl_usd: i * 100_000, gecko_id: 'token-' + i, mcap_usd: i * 200_000 }));
  const price = records => Radar.compute(snapshot(records), RADAR_EVIDENCE).rows[0].value;
  const initial = price([...candidates, ...peers]);
  assert.notEqual(initial, price([{ ...candidates[0], tvl_usd: 900_000 }, ...peers]));
  assert.notEqual(initial, price([...candidates, ...peers.map(p => ({ ...p, mcap_usd: p.mcap_usd * 3 }))]));
});

test('costs distinguish free operations, absent reward and unsupported routes', () => {
  const input = { ...Economics.defaults(), gas: 0, impact: 0, bridge: 0, apr: 0, hourly: 0 };
  const row = { value: 100, plan: { reviewMinutes: 0, decision: 'Research next',
    route: { available: true, entryTx: 1, exitTx: 1, executionMinutes: 0 } } };
  assert.equal(Economics.scenario(row, input, 'base').net, null);
  assert.equal(Economics.scenario(row, { ...input, reward: 0 }, 'base').net, 0);
  assert.equal(Economics.scenario(row, { ...input, reward: 0 }, 'base').perHour, null);
  row.plan.route.available = false;
  const readOnly = Economics.scenario(row, { ...input, reward: 123 }, 'base');
  assert.equal(readOnly.capital, 0);
  assert.equal(readOnly.gross, 0);
  assert.equal(readOnly.cost, 0);
});

test('sealed snapshot reconciles every slug and reproduces the top three and models', () => {
  const result = Radar.compute(sealed(), RADAR_EVIDENCE);
  assert.equal(result.total, 758);
  assert.equal(result.rows.length, 176);
  assert.equal(result.counts.Candidate, 167);
  assert.equal(result.watchlist.length, 40);
  assert.equal(result.rows.filter(p => p.flags.includes('Watchlist conflict')).length, 9);
  assert.equal(result.validation.n, 87);
  assert.equal(result.broaderValidation.n, 101);
  assert.deepEqual(result.rows.slice(0, 3).map(p => [p.slug, p.value]),
    [['sentora-curator', 107119777], ['steakhouse-financial', 107047545], ['gauntlet', 80314001]]);
  assert.ok(Math.abs(result.validation.selected.med - 3.23) <= .05);
  assert.ok(Math.abs(result.validation.selected.p80 - 10.80) <= .05);
  assert.equal(result.validation.outer.length, 5);
  assert.deepEqual(result.bootstrap, { trials: 240, seed: 20261114 });
  const inputs = { ...Economics.defaults(), reward: 28 };
  const sentora = result.rows[0];
  assert.equal(Economics.scenario(sentora, inputs, 'zero').cost.toFixed(2), '19.92');
  assert.equal(Economics.scenario(sentora, inputs, 'base').net.toFixed(2), '8.08');
  assert.equal(Economics.scenario(sentora, inputs, 'stress').net.toFixed(2), '-27.92');
  const solana = params => result.rows.map(row => ({ row, s: Economics.scenario(row, params, 'base') }))
    .filter(({ row, s }) => (row.plan.route.available ? row.plan.network === 'Solana' : row.chains.includes('Solana')) &&
      s.minutes <= 35 && s.cost <= 35).sort((a, b) => (b.s.net ?? -Infinity) - (a.s.net ?? -Infinity) || a.row.rank - b.row.rank);
  assert.equal(solana(inputs).length, 26);
  assert.equal(solana(inputs)[0].row.slug, 'loopscale-lending');
  assert.ok(!solana({ ...inputs, gas: 10 }).some(r => r.row.slug === 'loopscale-lending'));
  assert.equal(Economics.scenario(result.rows.find(r => r.slug === 'usdd'), inputs, 'base').capital, 0);
  assert.ok(result.rows.find(r => r.slug === 'veda').plan.gates.missing.includes('exact deployment'));
});