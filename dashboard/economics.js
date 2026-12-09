(() => {
  const defaults = () => ({ capital: 1000, days: 14, gas: 2, impact: 20, bridge: 0, apr: 5, hourly: 20, reward: null });
  const valid = value => Number.isFinite(value) && value >= 0;
  const lookup = (map, key) => Object.hasOwn(map, key) ? map[key] : undefined;
  function planFor(record, eligibility, estimate, library) {
    const source = lookup(library.sources, record.slug) ?? null;
    const documented = record.chains.includes(source?.network);
    const network = documented ? source.network : record.chains.length === 1 ? record.chains[0] : null;
    const chainStatus = documented ? 'documented + snapshot' : network ? 'snapshot only' : 'deployment unconfirmed';
    const blocked = eligibility.state !== 'Candidate';
    const missing = [!source && 'primary product material', !network && 'exact deployment',
      estimate.confidence === 'Low' && 'independent valuation support'].filter(Boolean);
    const workflow = library.workflows.find(([pattern]) => new RegExp(pattern, 'i').test(record.category ?? ''));
    const [kind, action, exit, base] = workflow ? workflow.slice(1) : library.fallback;
    const routeSpec = lookup(library.routes, record.slug) ?? lookup(library.routes, kind);
    const [openAction, closeAction, entryTx, exitTx] = routeSpec ?? ['Verify a supported entry', 'Verify an unwind', 0, 0];
    const available = Boolean(source && network && !blocked && entryTx > 0);
    const executionMinutes = 2 * (entryTx + exitTx);
    const reviewMinutes = base + 7 * Number(!source) + 5 * Number(!network && record.chains.length > 1) + 5 * Number(blocked);
    const cadence = Math.abs(record.change) >= 10 ? 7 : 14;
    const stop = blocked ? 'Resolve the recorded scope conflict before participation.'
      : !source ? 'Stop if primary material cannot identify this product.'
      : !network ? 'Stop if the exact deployment cannot be verified.'
      : 'Stop if published terms, custody or the exit route cannot be verified.';
    const deployment = network ? 'Review ' + network + ' (' + chainStatus + ').'
      : 'Confirm one deployment before proceeding. Snapshot networks: ' + (record.chains.slice(0, 5).join(', ') || 'none recorded') + '.';
    const movement = record.change === null ? 'Seven-day movement is missing; find public period-end totals or leave it unknown.'
      : Math.abs(record.change) >= 10 ? 'Distinguish flows, asset prices and reporting changes behind the large weekly move.'
      : 'Compare reported TVL with one comparable position and record scope overlap.';
    const peer = estimate.peers.find(p => p.same) ?? estimate.peers[0];
    const routeNote = available
      ? 'Model one position on ' + network + ': ' + openAction + ', then ' + closeAction + '. Allow ' + executionMinutes +
        ' hands-on minutes, ' + entryTx + ' entry and ' + exitTx + ' exit fee estimates plus quote impact. Verify approvals, fees and the exit window first.'
      : 'Keep capital at $0 while access, product scope or the route remains unverified. Rebuild the cost estimate when evidence becomes available.';
    const product = source?.action ?? lookup(library.focus, record.slug) ?? action;
    const steps = [
      ['Identify ' + record.name + ' in official product material.', deployment, source ? 'See evidence trail.' : 'Find a primary source first.',
        'Budget $0 and 8 minutes.'].join(' '),
      [product, 'Use public read-only information.', 'Budget ' + (reviewMinutes - 12) + ' minutes and $0.', stop].join(' '),
      movement + ' Record one difference in exposure versus ' + (peer?.name ?? 'a documented peer') + '.',
      exit + ' Budget 4 minutes and $0 for the exit preview.',
      routeNote,
      'Recheck in ' + cadence + ' days for 5 minutes. Stop after two unresolved checks or if the review exceeds its budget.'
    ];
    return { steps, kind, source, network, chainStatus, evidence: source ? 'Product source reviewed' : 'Primary source unverified',
      reviewMinutes, cadence, cash: 0, decision: blocked ? 'Skip' : missing.length ? 'Wait' : 'Research next', stop,
      route: { openAction, closeAction, entryTx, exitTx, executionMinutes, available },
      gates: { blocked, missing, campaign: 'Unverified' },
      budget: { identify: 8, product: reviewMinutes - 12, exit: 4, followUp: 5, maxFollowUps: 2 } };
  }

  function scenario(row, inputs, mode) {
    const { route, reviewMinutes, decision } = row.plan;
    const required = route.available ? ['capital', 'days', 'gas', 'impact', 'bridge', 'apr', 'hourly'] : ['hourly'];
    const invalid = { missing: true, label: 'Check inputs' };
    if (!required.every(key => valid(inputs[key]))) return invalid;
    const capital = route.available ? inputs.capital : 0;
    const active = capital > 0;
    const factor = mode === 'stress' ? 2 : 1;
    const gas = active ? inputs.gas * factor : 0;
    const entry = route.entryTx * gas, exit = route.exitTx * gas;
    const impact = active ? capital * inputs.impact / 10000 * factor : 0;
    const bridge = active ? inputs.bridge * factor : 0;
    const carry = active ? capital * inputs.apr / 100 * inputs.days / 365 : 0;
    const minutes = reviewMinutes + (active ? route.executionMinutes : 0);
    const hours = minutes / 60, time = hours * inputs.hourly;
    const fees = entry + exit + impact + bridge, cost = fees + carry + time;
    const gross = mode === 'base' && route.available ? active && valid(inputs.reward) ? inputs.reward : null : 0;
    const net = gross === null ? null : gross - cost;
    const perHour = net !== null && hours > 0 ? net / hours : null;
    if (![cost, net ?? 0, perHour ?? 0].every(Number.isFinite)) return invalid;
    let label = decision;
    if (route.available && decision === 'Research next') {
      label = !active ? 'Review only' : net === null ? 'Set proceeds' :
        net < 0 ? 'Below break-even' : net === 0 ? 'Break-even' : 'Covers costs';
    }
    const maxEntryExitGas = active && gross !== null
      ? (gross - impact - bridge - carry - time) / (route.entryTx + route.exitTx) / factor : null;
    return { capital, entry, exit, impact, bridge, fees, carry, minutes, time, cost, gross, net, perHour, maxEntryExitGas,
      share: row.value > 0 ? 100 * cost / row.value : null, label };
  }
  globalThis.Economics = { defaults, scenario, planFor, lookup };
})();