(() => {
  const byText = (a, b) => (a > b) - (a < b);
  const text = value => typeof value === 'string' && !['', '-'].includes(value.trim()) ? value.trim() : null;
  const finite = value => Number.isFinite(value) ? value : null;
  const nonnegative = value => Number.isFinite(value) && value >= 0 ? value : null;
  const dateKey = value => {
    const key = text(value);
    if (!key || !/^\d{4}-\d\d-\d\d$/.test(key)) return null;
    const check = Date.parse(key);
    return Number.isFinite(check) && new Date(check).toISOString().startsWith(key) ? key : null;
  };

  function normalize(input) {
    const date = dateKey(input?.as_of);
    if (!date || nonnegative(input.floor_usd) === null || !Array.isArray(input.protocols) ||
      !Array.isArray(input.watchlist)) throw Error('Malformed snapshot header');
    const keys = new Set();
    const protocols = input.protocols.map(record => {
      const slug = text(record?.slug), name = text(record?.name), tvl = nonnegative(record?.tvl_usd);
      if (!slug || slug.length > 128 || /\s/.test(slug) || !name || !Number.isSafeInteger(tvl)) {
        throw Error('Invalid protocol identity or TVL: ' + (slug ?? '(missing slug)'));
      }
      if (keys.has(slug)) throw Error('Duplicate protocol slug: ' + slug);
      keys.add(slug);
      const recorded = dateKey(record.listed_at);
      const listed = recorded && recorded <= date ? recorded : null;
      const chains = Array.isArray(record.chains) ? record.chains.map(text).filter(Boolean) : [];
      return { slug, name, tvl, category: text(record.category), chains: Array.from(new Set(chains)).sort(byText),
        change: finite(record.change_7d), cap: nonnegative(record.mcap_usd), listed,
        gecko: text(record.gecko_id), symbol: text(record.symbol),
        age: listed === null ? null : (Date.parse(date) - Date.parse(listed)) / 86400000 };
    }).sort((a, b) => byText(a.slug, b.slug));
    const watchlist = input.watchlist.map(text).sort(byText);
    if (watchlist.some(slug => !keys.has(slug)) || new Set(watchlist).size !== watchlist.length) {
      throw Error('Watchlist contains duplicate or unknown slugs');
    }
    return { date, floor: input.floor_usd, source: text(input.source), protocols, watchlist };
  }

  const suffix = /(?:\s|[-_])(?:v\d+(?:\.\d+)?|\d+\.\d+)$/i;
  const established = /^(compound|euler|spark|aave|morpho|sushi|uniswap|curve|pancakeswap|yearn|balancer|aptos|pendle|frax|maker|sky|thorchain|velodrome|avalanche|polygon|binance|coinbase|lido|rocket pool|mantle|gmx|marginfi|kava|plasma|plume|katana|flying tulip|zircuit|figure markets|nado|solv|cian|mellow|ipor|loopscale|defi saver|polymarket|theo network|avant)\b/i;
  const exchanges = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
  const bridgeCategories = ['bridge', 'canonical bridge', 'cross chain bridge'];
  const wrapperCategories = ['restaked btc', 'stablecoin wrapper', 'anchor btc', 'decentralized btc'];
  const stakingCategories = ['liquid staking', 'liquid restaking', 'staking pool'];
  const cat = protocol => protocol.category?.toLowerCase() ?? '';

  function productType(protocol) {
    const { slug, name } = protocol;
    const category = cat(protocol);
    if (wrapperCategories.includes(category) || /\bwrapped\b/i.test(name) || ['wbtc', 'usdt0'].includes(slug)) return 'Wrapped asset';
    if (stakingCategories.includes(category) || /\b(?:staking|staked)\b/i.test(name)) return 'Staking product';
    if (bridgeCategories.includes(category)) return 'Bridge';
    if (category === 'cex' || exchanges.test(name)) return 'Exchange';
    if (suffix.test(name) || suffix.test(slug)) return 'Versioned product';
    return null;
  }

  function representative(protocol) {
    const brand = established.exec(protocol.name)?.[0].toLowerCase();
    if (brand && ['maker', 'sky'].includes(brand)) return 'maker-sky';
    return brand?.replaceAll(' ', '-') ?? protocol.gecko ?? protocol.slug.replace(suffix, '');
  }

  function groupFamilies(protocols) {
    const parents = new Map();
    function root(key) {
      const parent = parents.get(key);
      if (parent === undefined) return key;
      const ancestor = root(parent);
      parents.set(key, ancestor);
      return ancestor;
    }
    for (const protocol of protocols) {
      const key = root(representative(protocol));
      const links = [protocol.slug, ...(protocol.gecko ? ['token:' + protocol.gecko] : [])];
      for (const link of links) {
        const previous = root(link);
        if (previous !== key) parents.set(previous, key);
      }
    }
    return new Map(protocols.map(p => [p.slug, root(p.slug)]));
  }

  function screen(snapshot, sources) {
    const families = groupFamilies(snapshot.protocols);
    const watchlist = new Set(snapshot.watchlist);
    const pricedFamilies = new Map();
    for (const protocol of snapshot.protocols) {
      if (!(protocol.cap > 0 || protocol.gecko)) continue;
      const family = families.get(protocol.slug);
      if (!pricedFamilies.has(family)) pricedFamilies.set(family, []);
      pricedFamilies.get(family).push(protocol.slug);
    }
    const counts = {};
    const ledger = snapshot.protocols.map(p => {
      const family = families.get(p.slug), watch = watchlist.has(p.slug);
      const siblings = (pricedFamilies.get(family) ?? []).filter(slug => slug !== p.slug);
      const scope = Object.hasOwn(sources, p.slug) ? sources[p.slug].scope : null;
      const type = productType(p);
      const signals = [p.cap > 0 && 'positive market cap', p.gecko && 'CoinGecko ID', p.symbol && 'ticker'].filter(Boolean);
      const listedSignals = 'Snapshot fields: ' + signals.join(', ');
      const rules = [
        [type, type && 'Category, name or kit example indicates a ' + type.toLowerCase() + '.'],
        [p.cap > 0 && 'Recorded token with cap', listedSignals + '.'],
        [p.gecko && 'Token signal, cap unavailable', 'CoinGecko ID is recorded without a positive market cap.'],
        [p.symbol && 'Ambiguous ticker only', 'Ticker alone may denote a receipt, an asset or an independent token.'],
        [scope && 'Documented product scope', scope],
        [siblings.length && 'Family review', 'Family match to ' + siblings.join(', ') + '. parentProtocol and separate launch scope are unknown.'],
        ['Candidate', 'No ID, ticker or positive cap recorded. Parent and token status unverified.']
      ];
      const [state, reason] = rules.find(([match]) => match);
      const flags = [type, p.cap === 0 && 'Reported cap is zero', p.change === null && '7d missing',
        p.age === null && 'Tracking age missing', !p.chains.length && 'Network missing',
        siblings.length && 'Priced or identified same-family record', scope && 'Documented product scope',
        type && signals.length && listedSignals, watch && state !== 'Candidate' && 'Watchlist conflict',
        p.tvl >= snapshot.floor && !watch && 'At or above floor, outside watchlist'].filter(Boolean);
      counts[state] = (counts[state] ?? 0) + 1;
      return { slug: p.slug, name: p.name, category: p.category, state, flags, reason, watch,
        ranked: watch || state === 'Candidate', family };
    });
    return { ledger, families, counts };
  }

  function comparables(protocols, excludeProducts) {
    const tokens = new Map();
    const ordered = protocols.slice().sort((a, b) => b.tvl - a.tvl || byText(a.slug, b.slug));
    for (const p of ordered) {
      if (!p.gecko || !(p.cap > 0 && p.tvl > 0) || bridgeCategories.includes(cat(p)) || cat(p) === 'cex') continue;
      if (excludeProducts && ['Wrapped asset', 'Staking product', 'Exchange'].includes(productType(p))) continue;
      if (!tokens.has(p.gecko)) tokens.set(p.gecko, p);
    }
    return Array.from(tokens.values()).sort((a, b) => byText(a.slug, b.slug));
  }

  globalThis.Screening = { normalize, groupFamilies, screen, comparables, byText };
})();