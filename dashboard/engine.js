(() => {
  const { normalize, screen, comparables } = Screening;
  const canonical = value => {
    if (typeof value === 'number' && Number.isFinite(value)) return String(Number(value.toPrecision(11)));
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
    }
    return JSON.stringify(value);
  };
  const checksum = value => {
    const source = canonical(value);
    let left = 2166136261, right = 5381;
    for (let i = 0; i < source.length; i++) {
      left = Math.imul(left ^ source.charCodeAt(i), 16777619);
      right = Math.imul(right, 33) ^ source.charCodeAt(i);
    }
    return left.toString(36) + ':' + right.toString(36);
  };
  const sourceFor = (library, slug) => Economics.lookup(library.sources, slug);
  function study(snapshot, ledger, records, library) {
    const training = new Set(records.map(p => p.slug));
    const protocols = new Map(snapshot.protocols.map(p => [p.slug, p]));
    const indexed = new Map(ledger.map(item => [item.slug, item]));
    const catalog = ledger.map(item => {
      const p = protocols.get(item.slug), source = sourceFor(library, item.slug);
      const gaps = [p.cap === null && 'market cap', p.change === null && '7d movement',
        p.age === null && 'tracking date', !p.chains.length && 'deployment network',
        !source && 'reviewed primary material'].filter(Boolean);
      const basis = item.flags.includes('Watchlist conflict') ? 'Required watchlist inclusion with scope conflict' :
        item.ranked ? 'Candidate under snapshot screening' : 'Excluded under snapshot screening';
      return { slug: item.slug, family: item.family, training: training.has(item.slug),
        origin: source ? 'Reviewed product material + sealed snapshot' : 'Sealed snapshot only', gaps,
        source: source ? { url: source.url, network: source.network ?? null, scope: source.scope ?? null } : null,
        campaign: 'Unknown: no campaign eligibility or reward is established by this snapshot', basis };
    });
    return { records: catalog, reviewed: catalog.filter(e => e.source).length,
      rankedReviewed: catalog.filter(e => e.source && indexed.get(e.slug).ranked).length,
      training: records.map(p => ({ slug: p.slug, token: p.gecko, family: indexed.get(p.slug).family })),
      limits: ['Snapshot silence does not prove a future token launch.',
        'Product documentation supports scope and research actions, not reward eligibility.',
        'Resampled rank bands measure model stability, not launch probability.',
        'Held-out tests measure transfer across priced tokens in one snapshot.'] };
  }
  function compute(raw, library) {
    const snapshot = normalize(raw), { protocols, watchlist, date, source, floor } = snapshot;
    const { counts, ledger, families } = screen(snapshot, library.sources);
    const indexed = new Map(protocols.map(p => [p.slug, p]));
    const decisions = new Map(ledger.map(item => [item.slug, item]));
    const candidates = ledger.filter(item => item.ranked).map(item => indexed.get(item.slug));
    const clean = comparables(protocols, true), broad = comparables(protocols, false);
    const validation = Valuation.validate(clean, families, true);
    const broaderValidation = Valuation.validate(broad, families, false);
    const rows = Valuation.rank(candidates, clean, validation, families).map((estimate, i) => {
      const p = indexed.get(estimate.slug), item = decisions.get(estimate.slug);
      const plan = Economics.planFor(p, item, estimate, library);
      return { slug: p.slug, name: p.name, rank: i + 1, implied_value_usd: estimate.value, farm_steps: plan.steps,
        category: p.category, chains: p.chains, tvl_usd: p.tvl, change_7d: p.change, listed_at: p.listed, tracking_days: p.age,
        watch: item.watch, flags: item.flags, eligibility: item.state, reason: item.reason, ...estimate, plan };
    });
    const missing = Object.fromEntries(['cap', 'gecko', 'symbol', 'listed', 'change'].map(key =>
      [key, protocols.filter(row => row[key] === null).length]));
    const tokenKeys = new Set(clean.map(p => p.gecko));
    return { rows, date, source, floor, total: ledger.length, watchlist, counts, missing, ledger, validation, broaderValidation,
      evidence: study(snapshot, ledger, clean, library),
      removedComparables: broad.filter(p => !tokenKeys.has(p.gecko)).map(p => p.slug),
      bootstrap: { trials: Valuation.trials, seed: Valuation.seed } };
  }
  function projection(result) {
    const { rows, ledger, ...audit } = result;
    return { board: rows.map(row => [row.slug, row.rank, row.implied_value_usd, checksum(row)]),
      ledger: ledger.map(item => [item.slug, checksum(item)]), audit: checksum(audit) };
  }
  function confirm(result, expected) {
    const observed = projection(result);
    return expected && observed.audit === expected.audit &&
      JSON.stringify(observed.board) === JSON.stringify(expected.board) &&
      JSON.stringify(observed.ledger) === JSON.stringify(expected.ledger);
  }
  globalThis.Radar = { compute, projection, confirm };
})();