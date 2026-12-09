(() => {
  'use strict';
  const data = window.RADAR;
  if (!data) return;
  const model = window.RadarModel;
  const plans = window.RadarPlans;
  const app = document.querySelector('#app');
  const date = document.querySelector('#snapshot-date');
  date.textContent = date.dateTime = data.as_of;
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
  const exact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const usd = (n) => money.format(n);
  const dollars = (n) => '$' + exact.format(n);
  const percent = (n) => n === null ? '—' : (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  const multiple = (n) => n.toFixed(3) + '×';
  const total = data.rows.reduce((sum, r) => sum + r.implied_value_usd, 0);
  const watchlistCount = data.rows.filter((row) => row.watchlist).length;
  const bandMin = Math.log(Math.min(...data.rows.map(r => r.implied_value_low_usd)));
  const bandSpan = Math.log(Math.max(...data.rows.map(r => r.implied_value_high_usd))) - bandMin;
  const bandPosition = (value) => bandSpan ? 100 * (Math.log(value) - bandMin) / bandSpan : 50;
  const all = [...data.rows, ...data.live];
  const indexed = new Map(all.map((row) => [row.slug, row]));
  const categories = [...new Set(all.map(model.categoryOf))].sort();
  const chains = [...new Set(all.flatMap((row) => row.chains))].sort();
  const keys = ['rank', 'name', 'tvl_usd', 'change_7d', 'age_days', 'implied_value_usd', 'mcap_usd', 'ratio'];
  let state;

  function el(tag, attributes = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== null) node.setAttribute(key, value);
    }
    node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined));
    return node;
  }

  function readState() {
    const params = new URLSearchParams(location.hash.slice(1));
    const sort = params.get('sort');
    const tab = params.get('tab') === 'live' ? 'live' : '';
    const allowed = tab ? ['name', 'tvl_usd', 'change_7d', 'mcap_usd', 'ratio'] : keys.slice(0, 6);
    return {
      tab, p: params.get('p') || '', q: params.get('q') || '',
      category: categories.includes(params.get('category')) ? params.get('category') : '',
      chain: chains.includes(params.get('chain')) ? params.get('chain') : '',
      min: readBound(params.get('min')), max: readBound(params.get('max')),
      watch: params.get('watch') === '1' ? '1' : '',
      sort: allowed.includes(sort) ? sort : '',
      dir: params.get('dir') === 'asc' ? 'asc' : '',
    };
  }

  function readBound(value) {
    return value && Number.isFinite(Number(value)) && Number(value) >= 0 ? value : '';
  }

  function route(overrides = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...state, ...overrides })) {
      if (value) params.set(key, value);
    }
    return '#' + params.toString();
  }

  function updateFilters(overrides) {
    history.replaceState(null, '', route(overrides));
    state = readState();
    renderResults();
  }

  function metric(label, value, note) {
    return el('div', { class: 'metric' }, el('span', {}, label), el('strong', {}, value), el('small', {}, note));
  }

  function hero() {
    return el('section', { class: 'hero' },
      el('div', { class: 'hero-copy' },
        el('h1', {}, 'Token launch radar'),
        el('p', {}, 'Protocols with no token recorded, ranked by base FDV. Each range uses the middle half of traded peers’ market cap / TVL ratios.'),
        el('div', { class: 'metrics' },
          metric('PRE-TOKEN PROTOCOLS', String(data.rows.length), data.early_size + ' below the TVL floor'),
          metric('WATCHLIST COVERAGE', watchlistCount + ' / ' + data.watchlist_size, usd(data.floor_usd) + ' TVL floor'),
          metric('TOTAL IMPLIED FDV', usd(total), 'Sum across the ranked board'))),
      el('div', { class: 'radar-art', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'), el('i'),
        el('span', { class: 'sweep' }), el('b', { class: 'blip a' }), el('b', { class: 'blip b' }), el('b', { class: 'blip c' })));
  }

  function filterSummary(rows, live, sort) {
    const cap = live ? 'cap' : 'FDV';
    const selections = [
      ['category', 'Category', state.category], ['chain', 'Chain', state.chain],
      ['q', 'Search', state.q], ['min', 'Min ' + cap, state.min && '$' + state.min + 'M'],
      ['max', 'Max ' + cap, state.max && '$' + state.max + 'M'],
      ['watch', 'Coverage', !live && state.watch && 'Watchlist only'],
    ].filter(([, , value]) => value);
    if (!selections.length) return null;
    const changes = rows.map(r => r.change_7d).filter(Number.isFinite);
    const sum = rows.reduce((acc, r) => acc + (live ? r.mcap_usd : r.implied_value_usd), 0);
    const watched = rows.filter(r => r.watchlist).length;
    return el('section', { class: 'subset', 'aria-label': 'Filtered subset summary' },
      el('div', { class: 'subset-heading' },
        el('div', { class: 'eyebrow' }, live ? 'FILTERED TRADED PEERS' : 'FILTERED PRE-TOKEN BOARD'),
        el('h1', {}, sort === 'change_7d' ? '7-day TVL momentum' : 'Filtered protocol view'),
        el('div', { class: 'chips' }, selections.map(([key, label, value]) =>
          el('a', { href: route({ [key]: '' }), 'aria-label': 'Remove ' + label + ' filter' },
            label + ' · ' + value, el('b', { 'aria-hidden': 'true' }, '×'))))),
      el('div', { class: 'subset-stats' },
        metric('MATCHING PROTOCOLS', String(rows.length), live ? 'Traded peers' : watched + ' watchlist · ' + (rows.length - watched) + ' below floor'),
        metric(live ? 'SUMMED MARKET CAP' : 'SUMMED IMPLIED FDV', usd(sum), 'Protocol-wide values'),
        metric('MEDIAN 7D TVL CHANGE', percent(model.median(changes)), changes.length + ' reporting growth')));
  }

  function methodology() {
    return el('details', { class: 'method' },
      el('summary', {}, 'Model methodology'),
      el('p', {}, 'Implied FDV = ' + model.formula + ', rounded to whole dollars.'),
      el('ul', {}, model.notes.map((note) => el('li', {}, note))),
      el('p', {}, 'Tracked days use the sealed UTC snapshot date. Below the floor, the board ranks records with no token by base FDV, excluding exchange, bridge, liquid staking, liquid restaking and restaked BTC categories.'),
      el('p', {}, 'Observed market cap is a circulating-value proxy. Supply assumptions, launch dates and reward eligibility are unavailable.'));
  }

  function selectFilter(id, label, values, placeholder) {
    const select = el('select', { id }, el('option', { value: '' }, placeholder),
      values.map((value) => el('option', { value }, value)));
    select.value = state[id];
    select.addEventListener('change', () => updateFilters({ [id]: select.value }));
    return el('label', { class: 'field' }, el('span', {}, label), select);
  }

  function inputFilter(id, label, attributes) {
    const input = el('input', { id, ...attributes });
    input.value = state[id];
    input.addEventListener('input', () => updateFilters({ [id]: input.value }));
    return el('label', { class: 'field' }, el('span', {}, label), input);
  }

  function filters() {
    const watch = el('input', { type: 'checkbox' });
    watch.checked = !!state.watch;
    watch.addEventListener('change', () => updateFilters({ watch: watch.checked ? '1' : '' }));
    const live = !!state.tab;
    return el('div', { class: 'filters', role: 'group', 'aria-label': 'Filter protocols' },
      inputFilter('q', 'Search', { type: 'search', placeholder: 'Name, chain or category' }),
      selectFilter('category', 'Category', categories, 'All categories'),
      selectFilter('chain', 'Chain', chains, 'All chains'),
      inputFilter('min', live ? 'Min cap ($M)' : 'Min FDV ($M)', { type: 'number', min: '0', step: 'any', placeholder: '0' }),
      inputFilter('max', live ? 'Max cap ($M)' : 'Max FDV ($M)', { type: 'number', min: '0', step: 'any', placeholder: 'Any' }),
      live ? null : el('label', { class: 'check' }, watch, 'Watchlist only'));
  }

  function filterRows(rows) {
    const query = state.q.trim().toLowerCase();
    const min = state.min ? Number(state.min) * 1e6 : 0;
    const max = state.max ? Number(state.max) * 1e6 : Infinity;
    return rows.filter((row) => {
      const value = state.tab ? row.mcap_usd : row.implied_value_usd;
      const searchable = [row.name, row.slug, row.category, ...row.chains].join(' ').toLowerCase();
      return (!state.category || model.categoryOf(row) === state.category)
        && (!state.chain || row.chains.includes(state.chain))
        && (!state.watch || state.tab || row.watchlist)
        && searchable.includes(query) && value >= min && value <= max;
    });
  }

  function sortRows(rows, key, ascending) {
    const direction = ascending ? 1 : -1;
    const value = (row) => key === 'ratio' ? model.ratioOf(row) : row[key];
    return [...rows].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (x === y) return (a.rank ?? 0) - (b.rank ?? 0) || a.slug.localeCompare(b.slug);
      if (x == null) return 1;
      if (y == null) return -1;
      return direction * (typeof x === 'string' ? x.localeCompare(y) : x - y);
    });
  }

  function sortHead(key, label, sort, ascending) {
    const active = sort === key;
    const nextAsc = active ? !ascending : key === 'name' || key === 'rank';
    return el('th', { scope: 'col', 'aria-sort': active ? (ascending ? 'ascending' : 'descending') : null },
      el('a', { href: route({ sort: key, dir: nextAsc ? 'asc' : '' }), 'data-sort': key },
        label, el('span', { 'aria-hidden': 'true' }, active ? (ascending ? ' ↑' : ' ↓') : ' ↕')));
  }

  function protocolName(row) {
    const initials = row.name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
    const color = [...model.categoryOf(row)].reduce((sum, char) => sum + char.codePointAt(0), 0) % 5;
    return el('div', { class: 'protocol' },
      el('span', { class: 'monogram tone-' + color, 'aria-hidden': 'true' }, initials),
      el('div', {}, el('a', { class: 'row-link', href: route({ p: row.slug }) }, row.name),
        row.watchlist ? el('span', { class: 'watch-mark', title: 'On the sealed watchlist', 'aria-label': 'On the sealed watchlist' }, '◆') : null,
        el('span', { class: 'row-sub' }, row.chains.slice(0, 2).join(' · ') || 'Chain unreported',
          row.chains.length > 2 ? ' +' + (row.chains.length - 2) : '')));
  }

  function valueCell(row, live) {
    if (live) return el('td', { class: 'num value' }, usd(row.mcap_usd));
    const { implied_value_low_usd: low, implied_value_usd: base, implied_value_high_usd: high } = row;
    const start = bandPosition(low);
    return el('td', { class: 'num value', title: [low, base, high].map(dollars).join(' / ') },
      el('div', { class: 'valuation' },
        el('span', { class: 'track', 'aria-hidden': 'true' },
          el('i', { style: 'left:' + start + '%;width:' + (bandPosition(high) - start) + '%' }),
          el('b', { style: 'left:' + bandPosition(base) + '%' })), usd(base)),
      el('small', { class: 'range' }, usd(low) + ' – ' + usd(high)));
  }

  function table(rows, sort, ascending, live) {
    const headings = [
      ...(live ? [] : [['rank', 'Rank']]), ['name', 'Protocol'], [null, 'Category'],
      ['tvl_usd', 'TVL'], ['change_7d', '7D TVL'],
      live ? ['ratio', 'Cap / TVL'] : ['age_days', 'Tracked'],
      live ? ['mcap_usd', 'Market cap'] : ['implied_value_usd', 'Base FDV'],
    ];
    const heading = el('thead', {}, el('tr', {}, headings.map(([key, label]) =>
      key ? sortHead(key, label, sort, ascending) : el('th', { scope: 'col' }, label))));
    const body = el('tbody', {}, rows.map((row) => el('tr', {},
      live ? null : el('td', { class: 'num rank' }, String(row.rank).padStart(2, '0')),
      el('td', {}, protocolName(row)),
      el('td', {}, el('span', { class: 'category' }, model.categoryOf(row))),
      el('td', { class: 'num' }, usd(row.tvl_usd)),
      el('td', { class: 'num ' + (row.change_7d > 0 ? 'positive' : row.change_7d < 0 ? 'negative' : '') }, percent(row.change_7d)),
      el('td', { class: 'num muted' }, live ? multiple(model.ratioOf(row)) : row.age_days === null ? '—' : exact.format(row.age_days) + 'd'),
      valueCell(row, live))));
    return el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'Scrollable rankings' },
      el('table', { class: live ? 'live' : 'ranked', 'aria-label': live ? 'Calibration set' : 'Pre-token rankings' }, heading, body));
  }

  function renderResults() {
    const live = !!state.tab;
    const source = live ? data.live : data.rows;
    const sort = state.sort || (live ? 'mcap_usd' : 'implied_value_usd');
    const ascending = state.dir === 'asc';
    const rows = sortRows(filterRows(source), sort, ascending);
    const overview = document.querySelector('#overview');
    const subset = filterSummary(rows, live, sort);
    overview.replaceChildren(subset || (live ? tradedHero() : hero()));
    const peers = data.calibration.categories[state.category];
    const benchmark = document.querySelector('#benchmark');
    benchmark.replaceChildren(el('strong', {}, multiple(peers?.median ?? data.calibration.global)),
      el('span', {}, peers ? state.category + ' median cap / TVL · ' + peers.n + ' traded ' + (peers.n === 1 ? 'peer' : 'peers')
        : 'Global median cap / TVL · ' + data.live_size + ' traded peers'));
    const screen = document.querySelector('#results');
    screen.replaceChildren(
      el('div', { class: 'result-meta' },
        el('span', { role: 'status' }, rows.length + ' of ' + source.length + ' protocols'),
        el('span', { class: 'legend' }, live ? 'Observed snapshot market caps' : '◆ Watchlist　• Base FDV　━ Low–high on a shared log scale'),
        el('a', { href: state.tab ? '#tab=live' : '#' }, 'Reset view')),
      rows.length ? table(rows, sort, ascending, live) : el('p', { class: 'empty' }, 'No protocols match these filters.'));
  }

  function tradedHero() {
    return el('section', { class: 'hero' },
      el('h1', {}, 'Traded calibration peers'),
      el('p', {}, 'Observed market caps from the sealed snapshot supply the category and global benchmarks for the pre-token board.'),
      el('div', { class: 'metrics' },
        metric('TRADED PROTOCOLS', String(data.live.length), 'Positive market cap and TVL'),
        metric('CATEGORIES', String(Object.keys(data.calibration.categories).length), 'With traded peers'),
        metric('GLOBAL MEDIAN', multiple(data.calibration.global), 'Market cap / TVL')));
  }

  function board() {
    app.replaceChildren(el('div', { id: 'overview' }),
      el('nav', { class: 'tabs', 'aria-label': 'Token status' },
        el('a', { href: '#', 'aria-current': state.tab ? null : 'page' }, 'Pre-token board · ' + data.rows.length),
        el('a', { class: 'calibration-tab', href: '#tab=live', 'aria-current': state.tab ? 'page' : null },
          el('strong', {}, data.live_size + ' protocols with a traded token'),
          el('span', {}, 'Observed market cap / TVL → category medians'),
          el('b', {}, 'View peers →'))),
      el('div', { class: 'board-grid' },
        el('section', { class: 'board-card', 'aria-label': 'Protocol board' }, filters(), el('div', { id: 'results' })),
        el('aside', { class: 'sidebar' },
          el('section', { class: 'side-card' }, el('div', { class: 'eyebrow' }, 'VALUATION MODEL'),
            el('h2', {}, 'From TVL to FDV'),
            el('p', {}, 'Thinly sampled categories borrow more of the global median. A single peer gets ' +
              (100 / (1 + data.calibration.strength)).toFixed(1) + '% category weight.'),
            el('div', { class: 'side-metric', id: 'benchmark' }),
            el('div', { class: 'formula' }, model.formula), methodology()),
          el('section', { class: 'side-card secondary' }, el('h2', {}, 'Limits of this model'),
            el('p', {}, 'Traded market cap is a proxy for FDV. The peer range cannot establish launch probability, tokenomics or airdrop allocation.'),
            el('a', { href: '#tab=live' }, 'Explore the ' + data.live_size + ' calibration peers →')))));
    renderResults();
  }

  function factor(label, number, note) {
    return el('div', { class: 'factor' }, el('span', {}, label), el('strong', {}, number), el('small', {}, note));
  }

  function valuation(row) {
    if (!row.rank) return el('section', { class: 'side-card' }, el('h2', {}, 'Calibration peer'),
      el('p', {}, 'This market cap / TVL observation contributes to the global and category medians.'),
      el('div', { class: 'factors' },
        factor('Market cap', dollars(row.mcap_usd), 'Observed'), factor('TVL', dollars(row.tvl_usd), 'Observed'),
        factor('Peer ratio', multiple(model.ratioOf(row)), model.categoryOf(row))));
    const calc = model.estimate(row, row.age_days, data.calibration);
    const peers = calc.peers;
    const highAtCeiling = peers.n > 0 && calc.high === Math.max(1, Math.round(row.tvl_usd * peers.max));
    return el('section', { class: 'side-card breakdown' },
      el('div', { class: 'eyebrow' }, 'MODEL BREAKDOWN'),
      el('h2', {}, 'How the estimate adds up'),
      el('div', { class: 'formula' }, model.formula),
      el('div', { class: 'factors' },
        factor('TVL', dollars(row.tvl_usd), 'Snapshot input'),
        factor('Pooled peer multiple', multiple(calc.multiple), peers.n + ' traded category ' + (peers.n === 1 ? 'peer' : 'peers')),
        factor('7D growth factor', multiple(calc.growth), row.change_7d === null ? 'Missing → 0%' : percent(row.change_7d) + ' raw · ' + percent(calc.growthPct) + ' used'),
        factor('Age factor', multiple(calc.ageFactor), row.age_days === null ? 'Missing → 365 days' : exact.format(row.age_days) + ' tracked days' + (row.age_days > 730 ? ' · 730 used' : '')),
        factor('Chain factor', multiple(calc.chainFactor), calc.chains + ' chains · capped at 8'),
        factor('Category ceiling factor', multiple(calc.ceilingFactor), peers.n ? multiple(peers.max) + ' maximum traded cap / TVL' : 'No category peers')),
      el('div', { class: 'pool' },
        el('div', { class: 'pool-labels' },
          el('strong', {}, (100 * peers.weight).toFixed(1) + '% category'),
          el('strong', {}, (100 * (1 - peers.weight)).toFixed(1) + '% global')),
        el('div', { class: 'pool-track', 'aria-hidden': 'true' }, el('i', { style: 'width:' + (100 * peers.weight) + '%' })),
        el('p', {}, peers.n
          ? 'Log-scale blend of the ' + multiple(peers.median) + ' category median and the ' + multiple(data.calibration.global) +
            ' global median. Prior strength k = ' + data.calibration.strength + '.'
          : 'No traded category peers. The model uses the ' + multiple(data.calibration.global) + ' median from all ' + data.live_size + ' peers.')),
      el('div', { class: 'scenarios', 'aria-label': 'Implied FDV scenarios' },
        factor('Low FDV · Q1', usd(calc.low), multiple(calc.lowMultiple) + ' peer ratio'),
        factor('Base FDV · median', usd(calc.value), multiple(calc.multiple) + ' peer ratio'),
        factor('High FDV · Q3', usd(calc.high), multiple(calc.highMultiple) + ' peer ratio')),
      el('p', { class: 'range-note' }, 'Scenario labels show pooled peer ratios before adjustments.' +
        (highAtCeiling ? ' The high FDV reaches the category ceiling of ' + multiple(peers.max) + ' TVL.' : '')),
      methodology(),
      peers.n ? el('a', { class: 'peer-link', href: '#tab=live&category=' + encodeURIComponent(model.categoryOf(row)) },
        'View category calibration peers →') : null);
  }

  function planPanel(row) {
    const plan = plans.farmPlan(row, row.age_days ?? null);
    let number = 0;
    function renderStep(step) {
      return el('li', {},
        el('span', { class: 'step-number', 'aria-hidden': 'true' }, String(++number)),
        el('div', {}, el('h4', {}, step.label), el('p', {}, step.text),
          el('div', { class: 'step-meta' }, el('span', {}, el('b', {}, 'Cost '), step.cost),
            el('span', {}, el('b', {}, 'Time '), step.time))));
    }
    return el('section', { class: 'side-card plan' },
      el('div', { class: 'plan-heading' }, el('span', { class: 'eyebrow' }, 'FARM PLAN'), el('small', {}, plan.caveat)),
      el('h2', {}, plan.title + ' on ' + plan.chain),
      el('dl', { class: 'plan-summary' }, plan.terms.map(([label, value]) =>
        el('div', {}, el('dt', {}, label), el('dd', {}, value)))),
      plan.groups.map(group => el('section', {},
        el('h3', {}, group.title),
        el('ol', { start: number + 1 }, group.steps.map(renderStep)))));
  }

  function detail(row) {
    const back = route({ p: '' });
    app.replaceChildren(
      el('a', { class: 'back', href: back }, '← ' + (state.tab ? 'Back to calibration peers' : 'Back to rankings')),
      el('header', { class: 'detail-hero' },
        el('div', {}, el('div', { class: 'eyebrow' }, row.rank
          ? 'RANK ' + row.rank + ' / ' + data.rows.length + '  ·  ' + (row.watchlist ? 'WATCHLIST' : 'BELOW FLOOR')
          : 'TOKEN ALREADY TRADES'),
          el('h1', {}, row.name), el('p', {}, model.categoryOf(row) + ' · ' + (row.chains.join(' / ') || 'Chain unreported'))),
        metric(row.rank ? 'BASE IMPLIED FDV' : 'OBSERVED MARKET CAP', usd(row.implied_value_usd ?? row.mcap_usd),
          row.rank ? dollars(row.implied_value_usd) + ' · No token recorded' : 'Calibration set')),
      el('div', { class: 'detail-grid' }, valuation(row), planPanel(row)));
  }

  function render() {
    state = readState();
    const row = indexed.get(state.p);
    if (row) detail(row);
    else board();
  }

  app.addEventListener('click', (event) => {
    const sort = event.target.closest('[data-sort]');
    if (!sort || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.replaceState(null, '', sort.href);
    state = readState();
    renderResults();
    document.querySelector('[data-sort="' + sort.dataset.sort + '"]').focus({ preventScroll: true });
  });
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
  render();
})();
