import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import '../main.ts';

const [refArg, buildArg, visualArg, browserArg, gatesArg, destination] = process.argv.slice(2);
const ref = resolve(refArg), build = resolve(buildArg);
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const board = dir => json(join(dir, 'board.json')).rows;
const audit = dir => json(join(dir, 'audit.json'));
const expected = audit(ref), actual = audit(build), before = board(ref), after = board(build);
const oldCost = vm.runInNewContext(['src/evidence.js', 'dashboard/planning.js'].map(file =>
  readFileSync(join(ref, '..', file), 'utf8')).join('\n') + '\nRadarPlanning');
const sha = value => createHash('sha256').update(value).digest('hex');
const fingerprint = item => JSON.stringify(item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort().map(([k, value]) => [k, fingerprint(value)]))
  : Array.isArray(item) ? item.map(fingerprint) : item);
const same = (a, b) => fingerprint(a) === fingerprint(b);
const bySlug = rows => new Map(rows.map(r => [r.slug, r]));
const compare = (old, fresh, check) => {
  const a = bySlug(old), b = bySlug(fresh);
  const slugs = Array.from(new Set([...a.keys(), ...b.keys()]));
  const failures = slugs.filter(slug => !a.has(slug) || !b.has(slug) || !check(a.get(slug), b.get(slug)));
  return { total: slugs.length, passed: slugs.length - failures.length, failures };
};
const rate = entry => entry.passed / entry.total;
const pass = yes => ({ total: 1, passed: Number(Boolean(yes)), failures: yes ? [] : ['check failed'] });
const tags = item => item.flags.includes('Watchlist conflict');
const watch = rows => rows.filter(r => r.watch);
const closeUsd = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(a) * .001);
const close = (a, b, tolerance) => a == null || b == null ? a === b : Math.abs(a - b) <= tolerance;
const eligible = {
  ledgerSlugs: compare(expected.ledger, actual.ledger, () => true),
  perSlugState: compare(expected.ledger, actual.ledger, (a, b) => a.state === b.state),
  boardSlugs: compare(before, after, () => true),
  watchlist: compare(watch(before), watch(after), () => true),
  conflicts: compare(before, after, (a, b) => tags(a) === tags(b))
};
function agrees(on, now) {
  if (!on || !now) return on === now;
  return on.n === now.n && close(on.med, now.med, .05) && close(on.p80, now.p80, .05) &&
    close(on.cover50, now.cover50, .005) && close(on.cover80, now.cover80, .005) &&
    close(on.rmse, now.rmse, .05) && close(on.rho, now.rho, .005);
}
function models(a, b) {
  const cohort = r => r.cohort && Object.fromEntries(Object.entries(r.cohort).filter(([key]) => !['selected', 'robust'].includes(key)));
  return a.n === b.n && a.families === b.families && same(a.outer, b.outer) && same(a.choices, b.choices) &&
    same(a.model, b.model) && same(cohort(a), cohort(b)) && agrees(a.selected, b.selected) &&
    agrees(a.cohort?.selected, b.cohort?.selected) && agrees(a.cohort?.robust, b.cohort?.robust) &&
    a.metrics.length === b.metrics.length && a.metrics.every((item, i) =>
      item.name === b.metrics[i].name && agrees(item, b.metrics[i]));
}
const valuation = {
  dollars: compare(before, after, (a, b) => closeUsd(a.value, b.value)),
  order: compare(before, after, (a, b) => close(a.rank, b.rank, 1)),
  intervals: compare(before, after, (a, b) => ['low', 'high', 'innerLow', 'innerHigh'].every(k => closeUsd(a[k], b[k]))),
  bootstrap: compare(before, after, (a, b) => ['p10', 'p90', 'top10'].every(k =>
    close(a.rankBand[k], b.rankBand[k], k === 'top10' ? .005 : 1)) && same(expected.bootstrap, actual.bootstrap)),
  validation: pass(models(expected.validation, actual.validation) && models(expected.broaderValidation, actual.broaderValidation))
};
const seeded = before.slice().sort((a, b) => sha('20261114:' + a.slug).localeCompare(sha('20261114:' + b.slug)));
const sample = new Set();
for (const field of [r => r.plan.decision, r => Boolean(r.plan.source), tags, r => r.confidence, r => r.plan.route.available, r => r.plan.kind]) {
  for (const key of new Set(seeded.map(field))) seeded.filter(r => field(r) === key).slice(0, 2).forEach(r => sample.add(r.slug));
}
for (const r of seeded) {
  if (sample.size >= 30) break;
  sample.add(r.slug);
}
const expectedEvidence = bySlug(expected.evidence.records), actualEvidence = bySlug(actual.evidence.records);
const defaultInputs = Economics.defaults();
const modes = ['zero', 'base', 'stress'];
function scenarios(a, b, inputs) {
  return modes.every(mode => {
    const left = oldCost.budgetCase(a, inputs, mode), right = Economics.scenario(b, inputs, mode);
    return Object.keys(left).every(key => typeof left[key] === 'number'
      ? close(left[key], right[key], .01) : left[key] === right[key]);
  });
}
const evidence = {
  triage: compare(before, after, (a, b) => a.plan.decision === b.plan.decision && same(a.plan.gates, b.plan.gates)),
  sources: compare(before, after, (a, b) => tags(a) === tags(b) && same(expectedEvidence.get(a.slug), actualEvidence.get(b.slug)) &&
    same(a.plan.source, b.plan.source) && (!sample.has(a.slug) || same(a.farm_steps, b.farm_steps))),
  routes: compare(before, after, (a, b) => same(a.plan.route, b.plan.route) && close(a.plan.reviewMinutes, b.plan.reviewMinutes, 0) &&
    a.plan.network === b.plan.network && a.plan.chainStatus === b.plan.chainStatus),
  scenarios: compare(before, after, (a, b) => scenarios(a, b, defaultInputs)),
  changes: compare(before, after, (a, b) => [
    { reward: 28 }, { reward: 0 }, { reward: 28, gas: 10 }, { capital: 0, hourly: 0, reward: 0 },
    { capital: 750, bridge: 4, apr: 9, days: 45, gas: 1, impact: 60, hourly: 35, reward: 70 }
  ].every(edit => scenarios(a, b, { ...defaultInputs, ...edit })))
};
const visuals = json(visualArg), browser = json(browserArg), gates = json(gatesArg);
const sum = items => items.reduce((a, b) => a + b, 0);
const score = (checks, points) => points * sum(Object.values(checks).map(rate)) / Object.keys(checks).length;
const groups = {
  eligibility: score(eligible, 20), valuation: score(valuation, 25), evidence: score(evidence, 20),
  ux: sum(Object.values(browser.flows).map(Number)) * 2 + visuals.views.filter(r => r.pass).length * .8,
  build: score(Object.fromEntries(Object.entries(gates).map(([key, flag]) => [key, pass(flag)])), 15)
};
const top = before.slice(0, 3).every((r, i) => r.slug === after[i].slug && r.value === after[i].value);
const conditions = { snapshot: actual.ledger.length === 758 && after.length === 176 && watch(after).length === 40,
  top, sentora: browser.sentora.positive === 8.08 && browser.sentora.breakEven === 19.92 && browser.sentora.stress === -27.92,
  loopscale: browser.filteredCount === 26 && browser.flows.savedFiltersExport === true,
  browser: browser.visited === 176 && browser.offline && !browser.errors.length && !browser.remote.length,
  build: gates.cleanOffline && gates.preflight,
  groupFloor: Object.values(groups).every((points, i) => points >= [.8 * 20, .8 * 25, .8 * 20, .8 * 20, .8 * 15][i]) };
const total = sum(Object.values(groups));
const result = { total, threshold: total >= 90 && Object.values(conditions).every(Boolean), groups, conditions,
  eligible, valuation, evidence, sample: [...sample], visuals, browser, gates,
  reference: { snapshot: json(join(ref, 'manifest.json')).snapshot.sha256 },
  rebuilt: { snapshot: json(join(build, 'manifest.json')).snapshot.sha256,
    dossier: json(join(build, 'manifest.json')).assets.find(item => item.path === 'dossier.json')?.sha256 } };
writeFileSync(destination, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ total, groups, conditions,
  differences: Object.fromEntries(Object.entries({ ...eligible, ...valuation, ...evidence }).map(([key, n]) => [key, n.failures.length])) }));