(() => {
  const main = document.querySelector('main');
  const verification = document.querySelector('#verification');
  const { scenario, defaults } = Economics;
  const moneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
  const compactFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, notation: 'compact' });
  const usd = n => n == null ? '—' : moneyFormat.format(n);
  const compact = n => n == null ? '—' : compactFormat.format(n);
  const percent = n => n == null ? '—' : (n * 100).toFixed(1) + '%';
  const decimal = n => n == null ? '—' : n.toFixed(2);
  const encode = value => String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const sortedUnique = values => Array.from(new Set(values.filter(Boolean))).sort();
  const href = row => '#detail/' + encodeURIComponent(row.slug);
  const gap = r => r.rankBand.p90 - r.rankBand.p10;
  const range = r => r.rankBand.p10 + '–' + r.rankBand.p90;
  const pressed = value => String(Boolean(value));
  const checked = value => value ? ' checked' : '';
  const badge = word => `<span class="badge ${word.toLowerCase().replaceAll(' ', '-')}">${encode(word)}</span>`;
  const button = (cmd, value) => `<button type="button" data-action="${cmd}">${value}</button>`;
  const panel = (title, body) => `<section class="panel inset"><h2>${title}</h2>${body}</section>`;
  const stat = (name, value, note) => `<div class="stat"><small>${name}</small><strong>${value}</strong><span>${note}</span></div>`;
  const list = (arr, tag) => arr.map(item => `<${tag}>${item}</${tag}>`).join('');
  const table = (heads, rows) => `<div class="table-scroll" tabindex="0"><table><thead><tr>${list(heads, 'th')}</tr></thead><tbody>${list(rows.map(row => list(row, 'td')), 'tr')}</tbody></table></div>`;
  const modes = { zero: 'No reward', base: 'Your proceeds', stress: 'Double friction · no reward' };
  const inputFields = [['capital', 'Position ($)'], ['days', 'Holding days'], ['gas', 'Gas / tx ($)'],
    ['hourly', 'Time ($/hr)'], ['reward', 'Proceeds if paid ($)'], ['impact', 'Round-trip impact (bp)'],
    ['bridge', 'Bridge total ($)'], ['apr', 'Carry (% per year)']];
  const columns = [
    ['rank', 'Rank', r => r.rank], ['name', 'Protocol', r => r.name], ['tvl', 'TVL', r => r.tvl_usd, true],
    ['change', '7d TVL', r => r.change_7d, true], ['value', 'Value if issued', r => r.value, true],
    ['span', 'Rank P10–P90', gap], ['net', 'Scenario net', (_, cost) => cost.net, true],
    ['decision', 'Decision', r => r.plan.decision]
  ];
  const emptyFilters = () => ({ q: '', category: '', chain: '', decision: '', maxSpan: '', maxCost: '', maxMinutes: '',
    below: false, watch: false, saved: false, supported: false });
  const state = { filters: emptyFilters(), page: 1, key: 'rank', descending: false, inputs: defaults(), mode: 'zero',
    auditText: '', auditGroup: '', comparison: new Set(), saved: new Set() };
  let report, bySlug, sourceRows, evidence;
  try {
    const stored = JSON.parse(localStorage.getItem('token-radar-rebuild-saved') ?? '[]');
    if (Array.isArray(stored)) state.saved = new Set(stored.filter(s => typeof s === 'string'));
  } catch {}
  const costs = r => scenario(r, state.inputs, state.mode);
  function results() {
    const { filters, saved } = state;
    const { q, category, chain, decision, maxSpan, maxCost, maxMinutes } = filters;
    const search = q.trim().toLowerCase();
    const limits = {
      maxSpan: maxSpan === '' ? Infinity : Number(maxSpan),
      maxCost: maxCost === '' ? Infinity : Number(maxCost),
      maxMinutes: maxMinutes === '' ? Infinity : Number(maxMinutes)
    };
    const [, , read] = columns.find(([key]) => key === state.key);
    const filtered = [];
    for (const row of report.rows) {
      const cost = costs(row);
      const networks = row.plan.route.available ? [row.plan.network] : row.chains;
      if (search && !(row.name + ' ' + row.slug).toLowerCase().includes(search)) continue;
      if ((category && row.category !== category) || (chain && !networks.includes(chain)) ||
          (decision && row.plan.decision !== decision)) continue;
      if ((filters.below && row.tvl_usd >= report.floor) || (filters.watch && !row.watch) ||
          (filters.saved && !saved.has(row.slug)) || (filters.supported && row.confidence === 'Low')) continue;
      if (gap(row) > limits.maxSpan || (maxCost !== '' && !(cost.cost <= limits.maxCost)) ||
          (maxMinutes !== '' && !(cost.minutes <= limits.maxMinutes))) continue;
      filtered.push({ row, cost, sort: read(row, cost) });
    }
    return filtered.sort((a, b) => {
      if (a.sort == null || b.sort == null) return Number(a.sort == null) - Number(b.sort == null) || a.row.rank - b.row.rank;
      const direction = state.descending ? -1 : 1;
      return direction * Screening.byText(a.sort, b.sort) || a.row.rank - b.row.rank;
    });
  }
  function controls() {
    const inputs = fields => `<div class="scenario-inputs">${fields.map(([key, title]) =>
      `<label>${title}<input type="number" min="0" step="any" data-input="${key}" value="${state.inputs[key] ?? ''}"></label>`).join('')}</div>`;
    return `<section class="panel inset settings"><div class="actions"><b>Scenario</b>${Object.entries(modes).map(([key, label]) =>
      `<button data-case="${key}" aria-pressed="${pressed(key === state.mode)}">${label}</button>`).join('')}
      ${button('scenario-reset', 'Reset assumptions')}</div>${inputs(inputFields.slice(0, 5))}
      <details><summary>Impact, bridge and carry</summary>${inputs(inputFields.slice(5))}</details>
      <small>Editable USD assumptions. Proceeds apply in “Your proceeds”. Routes awaiting evidence model review only.</small></section>`;
  }
  function filterFields() {
    const { filters } = state;
    const select = (key, name, options) => `<label>${name}<select data-filter="${key}"><option value="">All</option>${options.map(value =>
      `<option${filters[key] === value ? ' selected' : ''}>${encode(value)}</option>`).join('')}</select></label>`;
    const number = (key, name) =>
      `<label>${name}<input type="number" min="0" data-filter="${key}" value="${encode(filters[key])}"></label>`;
    const flags = [['below', 'Below ' + compact(report.floor)], ['watch', 'Watchlist only'], ['saved', 'Saved only'], ['supported', 'Supported ranks']];
    return `<div class="filters"><label>Search<input id="q" data-filter="q" value="${encode(filters.q)}" placeholder="Name or slug"></label>
      ${select('category', 'Sector', sortedUnique(report.rows.map(r => r.category)))}
      ${select('chain', 'Network', sortedUnique(report.rows.flatMap(r => r.chains)))}
      ${select('decision', 'Read-only triage', ['Research next', 'Wait', 'Skip'])}
      ${number('maxSpan', 'Max rank spread')}${number('maxCost', 'Max total cost ($)')}${number('maxMinutes', 'Max active minutes')}</div>
      <div class="actions">${flags.map(([key, label]) =>
      `<label class="check"><input type="checkbox" data-filter="${key}"${checked(filters[key])}>${label}</label>`).join('')}
      ${button('reset', 'Reset')}${button('csv', 'CSV')}</div>`;
  }
  function boardRow({ row: r, cost }) {
    const { saved, comparison } = state;
    const cells = [
      `<td class="rank">${r.rank}</td>`,
      `<td><a href="${href(r)}"><b>${encode(r.name)}</b></a><small>${encode(r.category)}${r.watch ? ' · Watchlist' : ''}
        ${r.flags.includes('Watchlist conflict') ? ' · Conflict' : ''}</small></td>`,
      `<td>${compact(r.tvl_usd)}</td><td>${r.change_7d == null ? '—' : decimal(r.change_7d) + '%'}</td>`,
      `<td class="value">${compact(r.value)}<small>${compact(r.low)}–${compact(r.high)}</small></td>`,
      `<td>${range(r)}<small>${r.confidence} peer support</small></td>`,
      `<td class="${cost.net < 0 ? 'negative' : 'positive'}">${usd(cost.net)}<small>${usd(cost.cost)} to break even</small></td>`,
      `<td>${badge(cost.label)}<small>${encode(r.plan.kind)}${cost.minutes == null ? '' : ' · ' + cost.minutes + ' min'}</small></td>`,
      `<td><div class="tools"><button data-save="${encode(r.slug)}" aria-label="Save ${encode(r.name)}"
        aria-pressed="${pressed(saved.has(r.slug))}">${saved.has(r.slug) ? '★' : '☆'}</button>
        <input type="checkbox" data-compare="${encode(r.slug)}" aria-label="Compare ${encode(r.name)}"${checked(comparison.has(r.slug))}
        ${comparison.size >= 2 && !comparison.has(r.slug) ? 'disabled' : ''}></div></td>`
    ];
    return `<tr data-row="${encode(r.slug)}">${cells.join('')}</tr>`;
  }
  function updateBoard() {
    const host = document.querySelector('#results'), rows = results();
    const pages = Math.max(1, Math.ceil(rows.length / 15));
    state.page = Math.min(pages, Math.max(1, state.page));
    const pageRows = rows.slice((state.page - 1) * 15, state.page * 15);
    const details = [modes[state.mode], state.filters.maxCost !== '' && 'Cost ≤ ' + usd(Number(state.filters.maxCost)),
      state.filters.maxSpan !== '' && 'Rank band width ≤ ' + state.filters.maxSpan, 'Net after fees, carry and time'].filter(Boolean);
    const heading = `<div class="resulthead"><strong id="counts" role="status">${rows.length} of ${report.rows.length} protocols</strong><span>${encode(details.join(' · '))}</span></div>`;
    const labels = columns.map(([key, label]) => `<th scope="col"${key === state.key ?
      ' aria-sort="' + (state.descending ? 'descending' : 'ascending') + '"' : ''}><button data-sort="${key}">${label}</button></th>`).join('');
    host.innerHTML = heading + (pageRows.length ? `<div class="table-scroll" tabindex="0"><table><thead><tr>${labels}<th scope="col">Tools</th></tr></thead>
      <tbody>${pageRows.map(boardRow).join('')}</tbody></table></div><div class="pages">
      ${button('prev', 'Previous')}<span>Page ${state.page} of ${pages}</span>${button('next', 'Next')}</div>`
      : '<p class="empty">No protocols match. Clear search, expand the budget or reset filters.</p>');
    host.querySelector('[data-action=prev]')?.toggleAttribute('disabled', state.page === 1);
    host.querySelector('[data-action=next]')?.toggleAttribute('disabled', state.page === pages);
  }
  function rankings() {
    const v = report.validation;
    const weak = report.rows.slice(0, 10).filter(row => row.confidence === 'Low').length;
    main.innerHTML = `<section class="intro"><div><small class="eyebrow">DEFILLAMA · ${report.date}</small>
      <h1>Token launch rankings</h1><p>Conditional values and adjustable participation costs</p></div>
      <a href="#audit">${report.total} records reconciled →</a></section><p class="proof">
      <b>${report.watchlist.length}/${report.watchlist.length} watchlist</b>
      <a href="#method">${decimal(v.selected.med)}× vs ${decimal(v.metrics[0]?.med)}× median error</a>
      <span>${v.n} held-out peers · ${decimal(v.selected.p80)}× P80 · ${percent(v.selected.cover80)} in 80% band</span>
      <b>${weak}/10 top ranks have weak support</b></p>${controls()}
      <section class="panel board" aria-label="Protocol filters and ranks">${filterFields()}<div id="results"></div></section>`;
    updateBoard();
  }
  function decisionReceipt(row) {
    const s = costs(row), route = row.plan.route;
    const amounts = [['Principal exposed', s.capital], ['Cash friction', s.fees], ['Carry', s.carry],
      ['Time · ' + (s.minutes ?? '—') + ' min', s.time], ['Break-even proceeds', s.cost]];
    const actualCases = Object.entries(modes).map(([k, label]) => label + ' ' + usd(scenario(row, state.inputs, k).net));
    const note = route.available ? 'Route allowance: ' + route.entryTx + ' entry + ' + route.exitTx +
      ' exit transactions. Model assumes principal is returned.' : 'Review only pending route evidence.';
    document.querySelector('#scenario-results').innerHTML = `<p>${badge(s.label)} · ${modes[state.mode]} · <b>${usd(s.net)} net</b> · ${usd(s.perHour)} / active hour after time</p>
      <dl class="calc">${amounts.map(([label, value]) => `<div><dt>${label}</dt><dd>${usd(value)}</dd></div>`).join('')}</dl>
      <p>Entry ${usd(s.entry)} · Exit ${usd(s.exit)} · Impact ${usd(s.impact)} · Bridge ${usd(s.bridge)}. ${note}
      ${s.share == null ? '' : 'Break-even share of conditional cap: ' + s.share.toPrecision(3) + '%.'}</p>
      <p>${actualCases.join(' · ')}${s.maxEntryExitGas != null && s.maxEntryExitGas >= 0 ?
      ' · Break-even gas / tx ' + usd(s.maxEntryExitGas) : ''}</p>`;
  }
  function detail(row) {
    const { plan, terms: t, omitted } = row;
    const e = evidence.get(row.slug);
    const cards = [
      stat('Sealed TVL', compact(row.tvl_usd), row.tracking_days == null ? 'Tracking date unknown' : row.tracking_days + ' days tracked'),
      stat('Value if issued', usd(row.value), '80% band ' + compact(row.low) + '–' + compact(row.high)),
      stat('Rank stability', range(row), row.confidence + ' support · ' + percent(row.rankBand.top10) + ' top-10 refits'),
      stat('Active review', plan.reviewMinutes + ' min', encode(plan.network ?? 'Verify network'))
    ];
    const peers = row.peers.slice(0, 4).map(p => [encode(p.name), compact(p.tvl), compact(p.cap)]);
    const why = plan.gates.missing.length ? 'Before proceeding, verify ' + plan.gates.missing.join(', ') + '. ' : '';
    const model = [t.alpha, t.slope + ' × ln(TVL)', t.sector, ...t.features.map(f => f.term)].join(' + ');
    const omission = omitted ? `<p>Without ${encode(omitted.slug)}’s family: ${usd(omitted.value)} (${percent(omitted.value / row.value - 1)}).</p>` : '';
    main.innerHTML = `<a href="#board">← Rankings</a><section class="intro"><div>
      <small class="eyebrow">RANK ${row.rank} · ${encode(row.category)}</small><h1>${encode(row.name)}</h1>
      <p>${encode(row.reason)}${row.flags.includes('Watchlist conflict') ? ' · Watchlist conflict' : ''}</p></div>${badge(plan.decision)}</section>
      <div class="stats">${cards.join('')}</div>
      ${panel('Cost and break-even', '<div id="scenario-results" aria-live="polite"></div><p>' + encode(why + plan.stop) + '</p>')}
      <div class="detail-grid">${panel('From snapshot to valuation', `<p class="formula">USD = round(exp(${encode(model)}))</p>
      <p>${row.independent} independent nearby sector families / ${row.peerCount} priced records.
      ${row.outside > 1 ? row.outside.toFixed(2) + '× outside priced TVL range.' : 'Within priced TVL range.'}</p>
      ${table(['Nearest peers', 'TVL', 'Cap'], peers)}${omission}`)}
      ${panel('Protocol research plan', `<p>${encode(plan.evidence)} · ${encode(plan.network ?? 'Confirm deployment')} · Recheck in ${plan.cadence} days</p>
      <ol class="plan">${list(row.farm_steps.map(encode), 'li')}</ol>`)}</div>${controls()}
      <details class="panel inset"><summary>Evidence trail</summary><p>${encode(e.basis)} · ${encode(e.family)}</p>
      <p>Gaps: ${encode(e.gaps.join(', ') || 'None')}. ${encode(e.campaign)}</p>
      <p class="source">${encode(e.source?.url ?? 'Primary source unverified')} · Reviewed 2026-12-09</p>
      <pre>${encode(JSON.stringify(sourceRows.get(row.slug), null, 2))}</pre></details>`;
    decisionReceipt(row);
  }
  const compared = () => Array.from(state.comparison, slug => bySlug.get(slug)).filter(Boolean).sort((a, b) => a.rank - b.rank);
  function compareReceipt() {
    document.querySelector('#pair-results').innerHTML = table(['Protocol', 'Principal', 'Break-even', 'Net', 'Net / hr', 'Decision'],
      compared().map(row => {
        const cost = costs(row);
        return [encode(row.name), usd(cost.capital), usd(cost.cost), usd(cost.net), usd(cost.perHour), badge(cost.label)];
      }));
  }
  function compare() {
    const pair = compared();
    main.innerHTML = '<h1>Compare protocols</h1>';
    if (pair.length !== 2) {
      main.insertAdjacentHTML('beforeend', '<p>Select two protocols on Rankings.</p>');
      return;
    }
    const [a, b] = pair, change = Valuation.sensitivity(a, b);
    const overlap = a.rankBand.p90 >= b.rankBand.p10 && b.rankBand.p90 >= a.rankBand.p10;
    const effect = change.reversed ? 'The order reverses near ' + change.weight.toFixed(4) + '× sector weight.' :
      'No reversal over 0× to 2× sector weight.';
    const cards = pair.map(r => panel(`<a href="${href(r)}">${encode(r.name)}</a>`, `<p class="value">#${r.rank} · ${usd(r.value)}</p>
      <p>${badge(r.plan.decision)} · ${r.plan.reviewMinutes} min · Ranks ${range(r)}</p><p>${encode(r.plan.stop)}</p>`));
    main.insertAdjacentHTML('beforeend', `<div class="detail-grid">${cards.join('')}</div>${panel('Can the order reverse?',
      '<p>' + effect + ' Rank stability bands ' + (overlap ? 'overlap.' : 'do not overlap.') + '</p>')}
      ${controls()}<div id="pair-results" aria-live="polite"></div>`);
    compareReceipt();
  }
  function ledgerRows() {
    const text = state.auditText.toLowerCase();
    const hits = report.ledger.filter(r => (!state.auditGroup || r.state === state.auditGroup) &&
      (r.slug + ' ' + r.name + ' ' + r.state).toLowerCase().includes(text));
    document.querySelector('#audit-results').innerHTML = `<p role="status">${hits.length} matches ${encode(state.auditGroup)}</p>` +
      table(['Slug', 'State', 'Reason and gaps'], hits.map(r =>
        [r.ranked ? `<a href="${href(r)}">${encode(r.slug)}</a>` : encode(r.slug), encode(r.state),
          encode(r.reason) + '<small>' + encode(evidence.get(r.slug).gaps.join(' · ')) + '</small>']));
  }
  function ledger() {
    main.innerHTML = `<h1>Snapshot reconciliation</h1><p>${report.total} unique slugs · ${encode(report.source)}</p>
      <div class="group-cards">${Object.entries(report.counts).map(([key, n]) =>
      `<button data-state="${encode(key)}" aria-pressed="${pressed(key === state.auditGroup)}">${encode(key)} <b>${n}</b></button>`).join('')}</div>
      <section class="panel inset"><label>Search ledger <input id="audit-q" value="${encode(state.auditText)}"></label>
      ${button('audit-reset', 'Clear')}<div id="audit-results"></div></section>`;
    ledgerRows();
  }
  function method() {
    const v = report.validation, cohort = v.cohort;
    const metrics = (name, p) => [encode(name), p.n, decimal(p.med), decimal(p.p80), decimal(p.rmse), decimal(p.rho), percent(p.cover80)];
    const trials = [metrics('Nested selector · clean', v.selected),
      ...(cohort ? [metrics('Later tracking cohort', cohort.selected)] : []),
      metrics('Broader priced cohort', report.broaderValidation.selected), ...v.metrics.map(p => metrics(p.name, p))];
    const timing = cohort ? ` Later cohort ≥ ${cohort.cutoff}: ${cohort.train} train, ${cohort.test} test.` : '';
    main.innerHTML = '<h1>Valuation evidence</h1>' +
      panel('Test design', '<ul>' + list(report.evidence.limits.map(encode), 'li') + '</ul><p>' + report.bootstrap.trials + ' family refits.' + timing + '</p>') +
      panel('Held-out comparison', table(['Model / test', 'n', 'Median ×', 'P80 ×', 'Log RMSE', 'Spearman', '80% cover'], trials)) +
      `<details class="panel inset"><summary>Training membership · ${report.evidence.training.length} priced tokens</summary>
      <p>${report.evidence.training.map(r => encode(r.slug) + ' [' + encode(r.family) + ']').join(' · ')}</p></details>`;
  }
  function routeSlug() {
    const fragment = location.hash;
    if (!fragment.startsWith('#detail/')) return null;
    try { return bySlug.get(decodeURIComponent(fragment.slice(8))); } catch { return null; }
  }
  function render() {
    const key = location.hash.slice(1);
    const pages = { compare, audit: ledger, method };
    const row = routeSlug();
    if (row) detail(row);
    else (Object.hasOwn(pages, key) ? pages[key] : rankings)();
    const active = !row && Object.hasOwn(pages, key) ? key : 'board';
    document.querySelectorAll('nav a').forEach(a => {
      if (a.hash === '#' + active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }
  function csv() {
    const fields = ['rank', 'slug', 'name', 'tvl_usd', 'change_7d', 'tracking_days', 'implied_value_usd'];
    const headings = fields.concat('rank_p10', 'rank_p90', 'scenario', 'principal_usd', 'break_even_usd', 'net_usd', 'decision');
    const rows = results().map(({ row, cost }) => [...fields.map(f => row[f]), row.rankBand.p10, row.rankBand.p90,
      state.mode, cost.capital, cost.cost, cost.net, cost.label]);
    const cell = v => {
      const raw = String(v ?? '');
      const prefix = typeof v === 'string' && /^(?:[ \u00a0]*[=+\-@]|[\t\r\n])/.test(raw) ? "'" : '';
      return '"' + prefix + raw.replaceAll('"', '""') + '"';
    };
    const content = [headings, ...rows].map(row => row.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'token-launch-radar.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function refreshCosts() {
    const row = routeSlug();
    if (row) decisionReceipt(row);
    else if (document.querySelector('#pair-results')) compareReceipt();
    else if (document.querySelector('#results')) updateBoard();
  }
  main.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.filter) {
      state.filters[el.dataset.filter] = el.type === 'checkbox' ? el.checked : el.value;
      state.page = 1;
      updateBoard();
    }
    if (el.id === 'audit-q') {
      state.auditText = el.value;
      ledgerRows();
    }
    if (el.dataset.input) {
      state.inputs[el.dataset.input] = Number.isFinite(el.valueAsNumber) ? el.valueAsNumber : null;
      state.page = 1;
      refreshCosts();
    }
  });
  main.addEventListener('change', e => {
    const { compare: slug } = e.target.dataset;
    if (!slug) return;
    const pair = state.comparison;
    if (e.target.checked && pair.size < 2) pair.add(slug);
    else pair.delete(slug);
    document.querySelector('#compare-count').textContent = pair.size || '';
    main.querySelectorAll('[data-compare]').forEach(el => { el.disabled = pair.size === 2 && !el.checked; });
  });
  main.addEventListener('click', e => {
    const el = e.target.closest('button');
    if (!el) return;
    const { action, sort, save, state: group, case: mode } = el.dataset;
    if (sort) {
      state.descending = state.key === sort ? !state.descending : Boolean(columns.find(x => x[0] === sort)[3]);
      state.key = sort;
      state.page = 1;
      updateBoard();
      main.querySelector('[data-sort=' + sort + ']')?.focus();
    }
    if (save) {
      const saved = state.saved;
      if (saved.has(save)) saved.delete(save);
      else saved.add(save);
      try { localStorage.setItem('token-radar-rebuild-saved', JSON.stringify([...saved])); } catch {}
      if (state.filters.saved) updateBoard();
      else {
        el.setAttribute('aria-pressed', pressed(saved.has(save)));
        el.textContent = saved.has(save) ? '★' : '☆';
      }
    }
    if (group) {
      state.auditGroup = state.auditGroup === group ? '' : group;
      ledger();
    }
    if (action === 'reset') {
      Object.assign(state, { filters: emptyFilters(), page: 1, key: 'rank', descending: false });
      rankings();
      main.querySelector('#q').focus();
    }
    if (action === 'csv') csv();
    if (action === 'prev' || action === 'next') {
      state.page += action === 'next' ? 1 : -1;
      updateBoard();
      (main.querySelector('[data-action=' + action + ']:not(:disabled)') ?? main.querySelector('.table-scroll'))?.focus();
    }
    if (action === 'audit-reset') {
      state.auditText = '';
      state.auditGroup = '';
      ledger();
      main.querySelector('#audit-q').focus();
    }
    if (mode || action === 'scenario-reset') {
      state.mode = mode ?? 'zero';
      if (!mode) {
        state.inputs = defaults();
        main.querySelectorAll('[data-input]').forEach(input => { input.value = state.inputs[input.dataset.input] ?? ''; });
      }
      main.querySelectorAll('[data-case]').forEach(button => button.setAttribute('aria-pressed', pressed(button.dataset.case === state.mode)));
      state.page = 1;
      refreshCosts();
    }
  });
  window.addEventListener('hashchange', () => {
    if (!report || location.hash === '#main') return;
    render();
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });
  try {
    const { raw, expected } = RADAR_INPUT;
    const computed = Radar.compute(raw, RADAR_EVIDENCE);
    if (!Radar.confirm(computed, expected)) {
      const mismatch = Radar.projection(computed).board.find((row, i) => JSON.stringify(row) !== JSON.stringify(expected?.board?.[i]));
      throw Error('Content or evidence mismatch' + (mismatch ? ' · ' + mismatch[0] : ''));
    }
    report = computed;
    bySlug = new Map(report.rows.map(row => [row.slug, row]));
    sourceRows = new Map(raw.protocols.map(row => [row.slug, row]));
    evidence = new Map(report.evidence.records.map(row => [row.slug, row]));
    verification.textContent = '✓ Recomputed · full content matched';
    verification.className = 'positive';
    render();
  } catch (error) {
    verification.className = 'negative';
    verification.textContent = 'Verification failed';
    main.innerHTML = '<h1>Snapshot mismatch</h1><p>' + encode(error.message) + '</p>';
  }
})();