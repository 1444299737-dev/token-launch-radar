// Shared by the Node entrypoint and the offline dashboard.
(function () {
  'use strict';

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const categoryOf = (p) => p.category ?? 'Uncategorized';
  const eligiblePeer = (p) => p.mcap_usd > 0 && p.tvl_usd > 0;
  const ratioOf = (p) => p.mcap_usd / p.tvl_usd;

  function quantile(sorted, fraction) {
    const position = (sorted.length - 1) * fraction;
    const lower = Math.floor(position);
    return sorted[lower] + (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower);
  }

  function median(values) {
    return values.length ? quantile([...values].sort((a, b) => a - b), 0.5) : null;
  }

  function quartiles(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return { q1: quantile(sorted, 0.25), median: quantile(sorted, 0.5), q3: quantile(sorted, 0.75) };
  }

  // Ratios span orders of magnitude. Pool proportional differences in log space.
  function pooled(global, center, weight) {
    return global * Math.pow((center ?? global) / global, weight);
  }

  // Hold out each traded peer from BOTH medians. Pick the prior strength
  // with the smallest absolute log error, giving each peer one vote.
  function fitStrength(ratios, groups, peers) {
    const strengths = [8, 16, 32, 64];
    if (peers.length < 2) return strengths.at(-1);
    const errors = strengths.map(() => 0);
    for (const [index, peer] of peers.entries()) {
      const global = median(ratios.filter((_, i) => i !== index));
      const local = groups.get(categoryOf(peer)).filter(i => i !== index).map(i => ratios[i]);
      const center = median(local);
      strengths.forEach((k, i) => {
        const predicted = pooled(global, center, local.length / (local.length + k));
        errors[i] += Math.abs(Math.log(predicted / ratios[index]));
      });
    }
    // Prefer stronger pooling in a tie.
    return strengths[errors.lastIndexOf(Math.min(...errors))];
  }

  function calibrate(protocols) {
    const peers = protocols.filter(eligiblePeer);
    if (!peers.length) throw new Error('The snapshot contains no usable market-cap peers');
    const ratios = peers.map(ratioOf);
    const distribution = quartiles(ratios);
    const groups = new Map();
    for (const [index, peer] of peers.entries()) {
      const category = categoryOf(peer);
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push(index);
    }
    const strength = fitStrength(ratios, groups, peers);
    const categories = Object.fromEntries([...groups].map(([category, indices]) => {
      const n = indices.length;
      const local = indices.map(i => ratios[i]);
      return [category, { n, ...quartiles(local), max: Math.max(...local), weight: n / (n + strength) }];
    }));
    return { global: distribution.median, distribution, count: peers.length, strength, categories };
  }

  const formula = 'TVL × peer multiple × growth × age × chains × category ceiling factor';
  const notes = [
    'Peer multiple = global median × (category median / global median) raised to n / (n + k). An empty category uses the global median.',
    'Each traded peer is held out in turn. Of 8, 16, 32 and 64, k gives the lowest mean absolute log error predicting held-out market cap / TVL.',
    'Low and high use the 25th and 75th percentiles of peer cap / TVL. Pool each percentile with its global counterpart using the same log weight.',
    'Growth = 1 + 0.25 × clamp(7d TVL change, −40%, +60%). Missing growth uses 0%.',
    'Age = 0.85 + 0.15 × min(tracked days, 730) / 730. Missing age uses 365 days.',
    'Chains = 1 + 0.025 × log₂(clamp(distinct chains, 1, 8)).',
    'If adjusted base FDV / TVL exceeds the highest traded category cap / TVL, scale the band down by ceiling / adjusted base ratio. Limit the high estimate to the same ceiling. Categories without peers have no ceiling.',
  ];

  function estimate(protocol, age, calibration) {
    const category = categoryOf(protocol);
    const peers = Object.hasOwn(calibration.categories, category)
      ? calibration.categories[category]
      : { n: 0, median: null, weight: 0 };
    const multiple = pooled(calibration.global, peers.median, peers.weight);
    const growthPct = clamp(protocol.change_7d ?? 0, -40, 60);
    const growth = 1 + 0.25 * growthPct / 100;
    const ageFactor = 0.85 + 0.15 * Math.min(age ?? 365, 730) / 730;
    const chains = new Set(protocol.chains).size;
    const chainFactor = 1 + 0.025 * Math.log2(clamp(chains, 1, 8));
    const adjustment = growth * ageFactor * chainFactor;
    const ceiling = peers.max ?? Infinity;
    const ceilingFactor = Math.min(1, ceiling / (multiple * adjustment));
    const fdv = ratio => Math.max(1, Math.round(protocol.tvl_usd * Math.min(ceiling, ratio * adjustment * ceilingFactor)));
    const lowMultiple = pooled(calibration.distribution.q1, peers.q1, peers.weight);
    const highMultiple = pooled(calibration.distribution.q3, peers.q3, peers.weight);
    return { peers, multiple, growthPct, growth, ageFactor, chains, chainFactor, ceilingFactor,
      lowMultiple, highMultiple, low: fdv(lowMultiple), value: fdv(multiple), high: fdv(highMultiple) };
  }

  const api = { calibrate, categoryOf, eligiblePeer, ratioOf, median, formula, notes, estimate };
  if (typeof module === 'object') module.exports = api;
  else window.RadarModel = api;
})();
