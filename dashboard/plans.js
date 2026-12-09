(function () {
  'use strict';

  // USD per action: planning assumptions only. Compare upper bounds, then chain names.
  const feeClasses = [
    ['low-fee ledger', 0.01, 0.25, ['Solana', 'Stellar', 'Algorand', 'Ripple', 'Sui']],
    ['rollup', 0.05, 0.50, ['Arbitrum', 'Base', 'Optimism', 'Ink', 'Unichain', 'Scroll', 'Blast', 'Linea']],
    ['low-fee EVM', 0.05, 0.75, ['Binance', 'Polygon', 'Avalanche', 'Monad', 'Flare', 'Sonic']],
    ['Ethereum L1', 2, 12, ['Ethereum']],
    ['Tron resource fees', 1, 15, ['Tron']],
    ['Bitcoin miner fees', 1, 20, ['Bitcoin']],
  ];
  const otherFees = ['unclassified network', 0.10, 5];
  const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
  const feeRange = ([, low, high]) => `$${low.toFixed(2)}–$${high.toFixed(2)}`;
  function deployments(chains) {
    return [...new Set(chains)].sort().map(chain => ({
      chain, fees: feeClasses.find(([, , , names]) => names.includes(chain)) ?? otherFees,
    })).sort((a, b) => a.fees[2] - b.fees[2]);
  }

  const routes = [
    [/Lending|Collateral Markets|Collateral Management/i, 'Supply only',
      'Supply an accepted liquid asset to a market with borrowing demand and idle liquidity. Leave borrowing and collateral toggles off.',
      'Review utilization and available cash weekly. If liquidity is thin, test a partial withdrawal early.',
      'Withdraw the supplied asset and redeem any receipt balance. Check available cash before signing.', 21, 2],
    [/Risk Curators|Allocator|Yield|Vault|Leveraged Farming|^Farm$/i, 'Unlevered vault',
      'Choose an unlevered vault with published allocations. Preview the shares for your test deposit, check the withdrawal queue, then supply only the quoted amount.',
      'Review the largest underlying exposures and share value weekly. Exit early if allocations change or withdrawals slow.',
      'Redeem the shares in the original asset. If redemption is queued, save the request ID and claim once it clears.', 28, 2],
    [/Dexs|Liquidity Manager/i, 'Liquidity position',
      'Split the budget between both assets in a liquid pool. Start in a correlated pair, use a wide range where applicable and preview the LP receipt.',
      'Check the price range, pool depth and divergence versus holding both assets. Rebalance only if fees justify the extra swap.',
      'Remove liquidity, collect accrued fees and consolidate only if the swap quote clears your slippage limit.', 14, 3],
    [/^CDP|Algo-Stables|Reserve Currency/i, 'Collateralized mint',
      'Check the collateral minimum and debt floor. Mint only if the quoted position can stay below half the liquidation threshold.',
      'Track the health ratio and stable asset peg. Keep repayment funds outside the position.',
      'Repay the full debt, including accrued fees, then withdraw collateral and revoke unused approvals.', 14, 3],
    [/Restaking|Staking|Anchor BTC|Decentralized BTC/i, 'Stake and test exit',
      'Confirm the accepted native or receipt asset, operator terms, unbonding delay and slashing exposure before staking.',
      'Check operator status and receipt pricing weekly. Keep the position small enough to tolerate the withdrawal delay.',
      'Request unstaking and claim when unlocked. Compare a receipt sale only if there is adequate market depth.', 28, 2],
    [/RWA|Stablecoin Issuer|Stablecoin Wrapper|CeDeFi|Dual-Token Stablecoin/i, 'Subscribe and redeem',
      'Check access rules, accepted settlement asset, redemption minimum and settlement schedule. Enter only if the same budget can redeem.',
      'Review reserve or backing disclosures, transfer rules and any change to the redemption window.',
      'Submit redemption for the underlying asset and reconcile the amount received after fees or settlement delays.', 28, 2],
    [/Basis Trading/i, 'Basis vault trial',
      'Inspect both legs of the hedge, collateral venue and redemption cut-off. Use a funded vault only if the minimum fits the trial.',
      'Compare hedge exposure with the deposit and check funding after fees. Record any change in the redemption window.',
      'Request redemption before the cut-off. Reconcile the proceeds after hedge-close costs.', 14, 2],
    [/Indexes/i, 'Basket redemption',
      'Preview minting the basket. Check component weights and whether redemption returns constituents or a single asset.',
      'Check for rebalances and compare the unit price with the value of its components.',
      'Preview and redeem the units. Record any fees for converting the returned assets.', 14, 2],
    [/Perpetual|Derivatives|Prediction|^Options$/i, 'Margin or settlement test',
      'Use an unlevered strategy if available. Preview margin or settlement mechanics with a small amount and check whether you can withdraw unused collateral.',
      'Check venue exposure, funding or settlement terms, and whether losses can exceed your initial test amount.',
      'Close any open exposure before withdrawing collateral. Confirm pending settlements and funding or closing fees.', 14, 2],
    [/Bridge|^Chain$|Payments|Crypto Card/i, 'Transfer test',
      'Check the supported source, destination and asset. Quote both the outbound and return paths, then send a test transfer if both fit the budget.',
      'Verify receipt on the destination explorer and keep the transfer ID. Avoid repeating volume solely for hypothetical rewards.',
      'Return the unused balance through the verified route when needed. Check whether return liquidity or a claim transaction is required.', 7, 1],
    [/Insurance/i, 'Cover quote',
      'Quote cover for an existing position and check exclusions, claims triggers and premium. Buy only if the cover has a practical use.',
      'Record policy terms and check incident reporting requirements during the cover period.',
      'Let the policy expire or cancel if supported. Reconcile the premium and withdraw any unused balance.', 28, 1],
    [/Governance Incentives|Token Locker/i, 'Governance preview',
      'Inspect the eligible position, voting calendar and unlock date. Use only the smallest reversible position that qualifies under published rules.',
      'Track proposal state and any vote weight or unlock changes. Keep the lock expiry in your calendar.',
      'Claim published incentives if eligible and withdraw the base position when the lock expires.', 14, 2],
  ];
  const fallback = ['Product and exit test',
    'Find the smallest published reversible action. Check accepted assets and any redemption minimum before committing.',
    'Save the position ID and monitor balance, fees and redemption terms.',
    'Reverse the action through the documented exit and reconcile the wallet balance.', 14, 2];

  function farmPlan(p, age) {
    const category = p.category ?? '';
    const route = routes.find(([pattern]) => pattern.test(category))?.slice(1) ?? fallback;
    const [title, entry, review, exit, days, transactions] = route;
    const options = deployments(p.chains);
    const start = options[0];
    const chain = start?.chain ?? 'unreported chain';
    const ageText = age === null ? 'tracking age unavailable' : `${age} days tracked`;
    const young = age !== null && age < 90;
    const falling = p.change_7d !== null && p.change_7d < -5;
    const trend = p.change_7d === null ? '7d change unreported' :
      `${p.change_7d > 0 ? '+' : ''}${Number(p.change_7d.toFixed(4))}% over 7d`;
    const tvl = compactUsd.format(p.tvl_usd);
    const capital = p.tvl_usd >= 1e9 ? 250 : p.tvl_usd >= 1e8 ? 150 : 75;
    const budget = start ? (young || age === null ? Math.floor(capital / 3) : capital) : 0;
    const hold = falling ? 7 : days;
    const risk = falling ? 'contract & exit liquidity' : young || age === null ? 'limited history & contract exposure' :
      p.tvl_usd < 50e6 ? 'thin exit liquidity' : 'contract & redemption terms';
    const capacity = p.tvl_usd >= 1e8 ? 'Check remaining market capacity and any per-wallet cap.' :
      'Quote a full withdrawal at the test size to check local depth.';
    const groups = [];
    function phase(title) {
      const steps = [];
      groups.push({ title, steps });
      return (label, text, cost, time) => steps.push({ label, text, cost, time });
    }
    const prepare = phase('Before you deposit');
    prepare('Check market capacity', `${p.name} records ${tvl} TVL, ${trend} and ${ageText}. ${capacity}`, '$0', '5–10 min');
    if (young || age === null) {
      prepare('Verify the deployment', `With ${ageText}, cap the trial at $${budget}. Match the contract to an audit and inspect upgrade controls before funding.`, '$0', '15 min');
    }
    if (falling) {
      prepare('Stress-test the exit', `With ${trend}, preview the return of your full test position in ${p.name}. Check depth and wait time. Skip entry if the exit would miss the ${hold}-day window.`, '$0 for preview', '5 min');
    }
    let gas = 'wallet quote required';
    if (start) {
      gas = feeRange(start.fees);
      const other = options.find(option => option.fees[2] > start.fees[2]);
      const comparison = other ? ` Compare ${other.chain} at ${feeRange(other.fees)}/tx.` : '';
      const reason = options.length > 1 ? `lowest estimated fee ceiling of ${options.length} chains` : 'only recorded chain';
      prepare('Price entry on ' + chain, `Start on ${chain} (${reason}). Allow ${gas}/tx for this ${start.fees[0]}.${comparison} Verify market support and quote round-trip funding.`,
        `${gas}/tx + any transfer fees`, '5–15 min + settlement');
    } else {
      prepare('Identify the network', `Confirm ${p.name}’s network, asset and contract from its documentation. Keep funds idle until the wallet can price entry and exit.`, '$0', '10 min');
    }
    const deposit = phase('Deposit & hold');
    deposit(title, entry, start ? `$${budget} principal + ~${transactions} tx at ${gas}/tx` : '$0 pending verification', '10–20 min');
    const cadence = falling ? 'Check exit depth daily.' : p.change_7d > 5 ? 'Recheck capacity after the TVL increase.' :
      p.change_7d === null ? 'Take a TVL baseline for the next review.' : 'Compare with the opening quote.';
    deposit('Review the position', review + ' ' + cadence, '$0 to review', `${hold} days · 5 min/${falling ? 'day' : 'week'}`);
    const unwind = phase('Exit');
    unwind('Unwind on ' + chain, exit, start ? `${gas}/tx + product fees` : 'quote gas before signing', '10–20 min + any unlock');
    const feeReserve = start ? Math.ceil((transactions + 3) * start.fees[2]) : 0;
    const budgetText = start ? `$${budget} principal + ~$${feeReserve} gas reserve` : '$0 pending chain verification';
    const terms = [['Budget', budgetText], ['Time', `${hold}-day trial`], ['Risk', risk]];
    const caveat = 'Reward eligibility unverified.';
    const summary = terms.map(([label, value]) => label + ' · ' + value).join(' | ') + '. ' + caveat;
    return { chain, title, budget, hold, terms, caveat, summary, groups, steps: groups.flatMap(group => group.steps) };
  }

  function stepText(step) {
    return `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  }

  const api = { farmPlan, stepText };
  if (typeof module === 'object') module.exports = api;
  else window.RadarPlans = api;
})();
