(() => {
  const { byText } = Screening;
  const BASE = 3, FOLD_SEED = 82747, TRIALS = 240, SEED = 20261114;
  const clamp = (x, lower, upper) => Math.max(lower, Math.min(upper, x));
  const size = record => Math.log(Math.max(1, record.tvl));
  const price = record => Math.log(record.cap);
  const usd = value => Math.round(clamp(Math.exp(value), 1, 1e14));
  const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
  const dot = (xs, ys) => xs.reduce((sum, x, i) => sum + x * ys[i], 0);
  function quantile(sample, probability) {
    const ordered = sample.slice().sort((x, y) => x - y);
    const position = probability * (ordered.length - 1);
    const lower = Math.floor(position), upper = Math.ceil(position);
    return ordered[lower] + (position - lower) * (ordered[upper] - ordered[lower]);
  }
  const middle = sample => quantile(sample, .5);
  function hash(key, seed) {
    let state = seed;
    for (const ch of String(key)) state = Math.imul(state ^ ch.charCodeAt(0), 16777619) >>> 0;
    return state;
  }
  function generator(seed) {
    let state = seed;
    return limit => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return Math.floor((state >>> 0) * limit / 4294967296);
    };
  }
  const fields = [
    ['change', '7d TVL change', p => p.change],
    ['age', 'tracking age', p => p.age === null ? null : Math.log1p(p.age)],
    ['width', 'network breadth', p => p.chains.length ? Math.log1p(p.chains.length) : null]
  ];
  const spec = (name, type, shrink = 0, features = []) => ({ name, type, shrink, features });
  const terms = fields.map(([key]) => key);
  const huber = (name, features) => spec(name, 'huber', 8, features);
  const models = [
    spec('Median cap / TVL', 'ratio'), spec('Ratio + sector shrinkage', 'ratio', 8),
    spec('Robust size curve', 'robust'), spec('Robust curve + sector', 'robust', 8),
    spec('Huber log-cap', 'huber'), spec('Huber + sector', 'huber', 8), spec('Huber + stronger sector pooling', 'huber', 20),
    ...fields.map(([key, label]) => huber('Huber + ' + label, [key])),
    huber('Huber + all three fields', terms),
    ...fields.map(([key, label]) => huber('All except ' + label, terms.filter(other => other !== key))),
    ...fields.map(([key, label]) => ({ ...huber('Placebo: ' + label, [key]), placebo: key }))
  ];

  function theilSen(records) {
    const xs = records.map(size), ys = records.map(price), slopes = [];
    for (const [i, x] of xs.entries()) {
      for (let j = 0; j < i; j++) {
        const dx = x - xs[j];
        if (Math.abs(dx) >= .65) slopes.push((ys[i] - ys[j]) / dx);
      }
    }
    const slope = slopes.length ? clamp(middle(slopes), .15, 1.25) : 1;
    return [middle(ys.map((y, i) => y - slope * xs[i])), slope];
  }

  function solve(system) {
    const n = system.length;
    for (let column = 0; column < n; column++) {
      let pivot = column;
      for (let row = column + 1; row < n; row++) {
        if (Math.abs(system[row][column]) > Math.abs(system[pivot][column])) pivot = row;
      }
      [system[column], system[pivot]] = [system[pivot], system[column]];
      const vector = system[column], scale = vector[column];
      if (Math.abs(scale) < 1e-10) continue;
      for (let j = column; j <= n; j++) vector[j] /= scale;
      for (const [i, row] of system.entries()) {
        if (i === column) continue;
        const factor = row[column];
        for (let j = column; j <= n; j++) row[j] -= factor * vector[j];
      }
    }
    return system.map(row => row[n]);
  }

  function iteratedHuber(xs, ys) {
    const n = xs[0].length;
    let theta = [middle(ys), ...Array(n - 1).fill(0)];
    for (let step = 0; step < 24; step++) {
      const residual = ys.map((y, i) => y - dot(xs[i], theta));
      const center = middle(residual);
      const mad = middle(residual.map(r => Math.abs(r - center)));
      const cutoff = 1.345 * Math.max(.08, 1.4826 * mad);
      const normal = Array.from({ length: n }, (_, i) =>
        Array.from({ length: n + 1 }, (_, j) => Number(i === j && i >= 2) * 2));
      for (const [k, x] of xs.entries()) {
        const w = Math.min(1, cutoff / Math.max(1e-8, Math.abs(residual[k])));
        for (let i = 0; i < n; i++) {
          const wx = w * x[i];
          for (let j = 0; j < n; j++) normal[i][j] += wx * x[j];
          normal[i][n] += wx * ys[k];
        }
      }
      const next = solve(normal);
      const stable = next.every((v, i) => Math.abs(v - theta[i]) < 1e-6);
      theta = next;
      if (stable) break;
    }
    return theta;
  }

  function fit(records, model) {
    if (!records.length) return { predict: p => size(p), explain: p =>
      ({ alpha: 0, slope: 1, tvlTerm: size(p), features: [], sector: 0 }) };
    const fieldMeta = fields.filter(([key]) => model.features.includes(key)).map(([, label, read]) => {
      const sample = records.map(read).filter(x => x !== null);
      const [lo, center, hi] = sample.length ? [.05, .5, .95].map(p => quantile(sample, p)) : [0, 0, 0];
      const width = sample.length ? Math.max(1e-6, quantile(sample, .75) - quantile(sample, .25)) : 1;
      return { label, read, transform: p => (clamp(read(p) ?? center, lo, hi) - center) / width };
    });
    const values = p => fieldMeta.map(meta => meta.transform(p));
    let slope = 1, alpha, weights = [];
    if (model.type === 'ratio') alpha = middle(records.map(p => price(p) - size(p)));
    if (model.type === 'robust') [alpha, slope] = theilSen(records);
    if (model.type === 'huber') {
      const at = middle(records.map(size));
      const [intercept, fittedSlope, ...fittedWeights] = iteratedHuber(
        records.map(p => [1, size(p) - at, ...values(p)]), records.map(price));
      slope = fittedSlope;
      weights = fittedWeights;
      alpha = intercept - slope * at;
    }
    const base = p => alpha + slope * size(p) + dot(values(p), weights);
    const residuals = new Map(), adjustments = new Map();
    if (model.shrink) {
      for (const p of records) {
        const key = p.category ?? '';
        if (!residuals.has(key)) residuals.set(key, []);
        residuals.get(key).push(price(p) - base(p));
      }
      for (const [key, errors] of residuals) {
        adjustments.set(key, middle(errors) * errors.length / (errors.length + model.shrink));
      }
    }
    const sector = p => adjustments.get(p.category ?? '') ?? 0;
    return { predict: p => base(p) + sector(p), explain: p => ({ alpha, slope, tvlTerm: slope * size(p),
      features: fieldMeta.map((m, i) => ({ label: m.label, term: m.transform(p) * weights[i], filled: m.read(p) === null })),
      sector: sector(p) }) };
  }

  const residual = item => item.actual - item.prediction;
  const errors = items => items.map(item => Math.abs(residual(item)));
  const band = items => [.25, .75, .1, .9].map(p => quantile(items.map(residual), p));
  function permute(records, field, seed) {
    const key = field === 'width' ? 'chains' : field;
    const next = generator(hash(field, seed) || 1);
    const pool = records.map(r => r[key]);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = next(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return records.map((p, i) => ({ ...p, [key]: pool[i] }));
  }

  function predictHeldOut(train, test, model, seed) {
    const placebo = model.placebo;
    const prediction = fit(placebo ? permute(train, placebo, seed) : train, model);
    const masked = test.map(p => ({ ...p, cap: null, gecko: null, symbol: null }));
    const records = placebo ? permute(masked, placebo, seed ^ 377) : masked;
    return records.map((p, i) => ({ slug: p.slug, actual: price(test[i]), prediction: prediction.predict(p) }));
  }

  const folds = (records, family, count) => Array.from({ length: count }, (_, i) =>
    records.filter(p => hash(family.get(p.slug), FOLD_SEED) % count === i)).filter(bucket => bucket.length);
  function validateEach(groups, seed) {
    const training = groups.map((_, i) => groups.filter((_, j) => j !== i).flat());
    return models.map(model => groups.flatMap((test, i) => predictHeldOut(training[i], test, model, seed + i)));
  }

  function choose(checks) {
    const stats = checks.map(errors).map(xs => [middle(xs), quantile(xs, .8)]);
    const [oldMedian, oldP80] = stats[BASE];
    const objective = ([med, p80]) => med + .25 * p80;
    return stats.reduce((best, [med, p80], i) => {
      if (models[i].placebo || med > oldMedian + .02 || p80 > oldP80 + .02 ||
          objective(stats[i]) > objective(stats[BASE]) - .04) return best;
      return objective(stats[i]) < objective(stats[best]) ? i : best;
    }, BASE);
  }

  function rankAverage(xs) {
    const indices = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b]);
    const ranks = Array(xs.length);
    let left = 0;
    while (left < xs.length) {
      let right = left + 1;
      while (right < xs.length && xs[indices[left]] === xs[indices[right]]) right++;
      const centered = (left + right - xs.length) / 2;
      for (let i = left; i < right; i++) ranks[indices[i]] = centered;
      left = right;
    }
    return ranks;
  }

  function metrics(items) {
    const err = items.map(residual), absolute = err.map(Math.abs);
    const x = rankAverage(items.map(p => p.actual)), y = rankAverage(items.map(p => p.prediction));
    const denom = Math.sqrt(dot(x, x) * dot(y, y));
    function coverage(low) {
      return mean(items.map((point, i) => Number(point.bands[low] <= err[i] && err[i] <= point.bands[low + 1])));
    }
    return { n: items.length, med: Math.exp(middle(absolute)), p80: Math.exp(quantile(absolute, .8)),
      rmse: Math.sqrt(mean(err.map(x => x * x))), rho: denom ? dot(x, y) / denom : null,
      cover50: coverage(0), cover80: coverage(2) };
  }

  function evaluateFold(groups, test, seed) {
    const checks = validateEach(groups, seed), choice = choose(checks), train = groups.flat();
    const evaluated = models.map((model, i) => {
      const bands = band(checks[i]);
      return predictHeldOut(train, test, model, seed + 1103).map(point => ({ ...point, bands }));
    });
    return { choice, evaluated, selected: evaluated[choice] };
  }

  function validate(records, families, withTime) {
    const groups = folds(records, families, 5), n = records.length;
    const familyCount = new Set(records.map(p => families.get(p.slug))).size;
    if (n < 8 || groups.length < 3) {
      return { n, families: familyCount, outer: [], metrics: [],
        selected: { n: 0, med: null, p80: null, rmse: null, rho: null, cover50: null, cover80: null },
        choices: models.map(() => 0), cohort: null, model: models[BASE], bands: [0, 0, 0, 0] };
    }
    const checked = [], selected = [], choices = models.map(() => 0);
    const outer = groups.map((test, i) => {
      const remainder = groups.filter((_, j) => i !== j);
      const result = evaluateFold(remainder, test, FOLD_SEED + 101 * i);
      choices[result.choice]++;
      checked.push(result.evaluated);
      selected.push(...result.selected);
      return { test: test.length, train: n - test.length, model: models[result.choice].name };
    });
    const full = validateEach(groups, FOLD_SEED), chosen = choose(full);
    let cohort = null;
    if (withTime) {
      const days = records.map(p => p.listed).filter(Boolean).sort(byText);
      const cutoff = days[Math.floor(days.length * .75)];
      const later = records.filter(p => p.listed && p.listed >= cutoff);
      const held = new Set(later.map(p => families.get(p.slug)));
      const earlier = records.filter(p => p.listed && p.listed < cutoff);
      const train = earlier.filter(p => !held.has(families.get(p.slug)));
      const timeGroups = folds(train, families, 4);
      if (train.length >= 12 && later.length >= 2 && timeGroups.length >= 2) {
        const result = evaluateFold(timeGroups, later, 19463);
        cohort = { cutoff, train: train.length, test: later.length, purged: earlier.length - train.length,
          missing: n - days.length, selected: metrics(result.selected), model: models[result.choice].name,
          robust: metrics(result.evaluated[BASE]) };
      }
    }
    return { n, families: familyCount, outer, metrics: models.map((m, i) => ({
      name: m.name, ...metrics(checked.flatMap(group => group[i]))
    })), selected: metrics(selected), choices, cohort, model: models[chosen], bands: band(full[chosen]) };
  }

  const byValue = (a, b) => b.value - a.value || byText(a.slug, b.slug);
  function bootstrap(candidates, records, model, families) {
    const groups = new Map();
    for (const p of records) {
      const family = families.get(p.slug);
      if (!groups.has(family)) groups.set(family, []);
      groups.get(family).push(p);
    }
    const blocks = Array.from(groups.values()), index = generator(SEED);
    const positions = new Map(candidates.map(p => [p.slug, []]));
    for (let trial = 0; trial < TRIALS; trial++) {
      const sample = blocks.flatMap(() => blocks[index(blocks.length)]);
      const fitted = fit(sample, model);
      const ranking = candidates.map(p => ({ slug: p.slug, value: usd(fitted.predict(p)) })).sort(byValue);
      ranking.forEach((p, i) => positions.get(p.slug).push(i + 1));
    }
    return new Map(Array.from(positions, ([slug, xs]) => [slug, {
      p10: Math.floor(quantile(xs, .1)), p90: Math.ceil(quantile(xs, .9)), top10: xs.filter(rank => rank <= 10).length / TRIALS
    }]));
  }

  function peersFor(record, records, families) {
    const family = families.get(record.slug);
    return records.filter(p => families.get(p.slug) !== family).map(p => {
      const same = record.category !== null && p.category === record.category;
      const common = record.chains.filter(c => p.chains.includes(c)).length;
      const available = new Set(record.chains.concat(p.chains)).size;
      const distance = Math.abs(size(record) - size(p)) + (same ? 0 : 1.5) - .28 * (common / Math.max(1, available));
      return { slug: p.slug, name: p.name, category: p.category, tvl: p.tvl, cap: p.cap, multiple: p.cap / p.tvl, same, distance };
    }).sort((a, b) => a.distance - b.distance || byText(a.slug, b.slug));
  }

  function rank(candidates, records, validation, families) {
    const { model, bands } = validation, fitted = fit(records, model);
    const ranks = bootstrap(candidates, records, model, families), removed = new Map();
    return candidates.map(p => {
      const prediction = fitted.predict(p), value = usd(prediction);
      const peers = peersFor(p, records, families);
      const nearby = peers.filter(peer => peer.same && peer.distance < 2);
      const independent = new Set(nearby.map(peer => families.get(peer.slug))).size;
      const sizes = peers.map(peer => peer.tvl);
      const lo = Math.min(...sizes), hi = Math.max(...sizes);
      const outside = peers.length ? p.tvl > hi ? p.tvl / hi : p.tvl < lo ? lo / Math.max(1, p.tvl) : 1 : 1;
      const confidence = outside > 1 || independent < 2 ? 'Low' : independent >= 5 && nearby[0].distance < 1 ? 'High' : 'Medium';
      const examples = peers.slice(0, 5), biggest = examples.reduce((best, r) => !best || r.cap > best.cap ? r : best, null);
      let omitted = null;
      if (biggest) {
        const family = families.get(biggest.slug);
        if (!removed.has(family)) removed.set(family, fit(records.filter(row => families.get(row.slug) !== family), model));
        omitted = { slug: biggest.slug, family, value: usd(removed.get(family).predict(p)) };
      }
      const [innerLow, innerHigh, low, high] = bands.map(offset => usd(prediction + offset));
      return { slug: p.slug, value, low, high, innerLow, innerHigh, rankBand: ranks.get(p.slug),
        terms: fitted.explain(p), independent, outside, confidence, same: independent, peerCount: peers.length, peers: examples, omitted };
    }).sort(byValue);
  }

  function sensitivity(a, b) {
    const value = (r, weight) => usd(r.terms.alpha + r.terms.tvlTerm +
      r.terms.features.reduce((sum, f) => sum + f.term, 0) + weight * r.terms.sector);
    const pair = weight => [value(a, weight), value(b, weight)];
    const sign = weight => Math.sign(value(a, weight) - value(b, weight)) || -byText(a.slug, b.slug);
    const baseline = sign(1), end = [0, 2].find(weight => sign(weight) !== baseline);
    if (end === undefined) return { reversed: false, zero: pair(0), twice: pair(2) };
    let lo = 1, hi = end;
    for (let i = 0; i < 26; i++) {
      const at = (lo + hi) / 2;
      if (sign(at) === baseline) lo = at;
      else hi = at;
    }
    const weight = Math.abs(end - hi) < .001 ? end : hi + Math.sign(end - 1) * .001;
    return { reversed: true, weight, values: pair(weight) };
  }

  globalThis.Valuation = { fit, validate, rank, sensitivity, trials: TRIALS, seed: SEED };
})();