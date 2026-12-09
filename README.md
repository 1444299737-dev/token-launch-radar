# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/1444299737-dev/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/1444299737-dev/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

An offline radar for DeFi protocols with no token recorded. It ranks base implied FDV using snapshot TVL, seven-day growth, days tracked and chain coverage. Traded peers supply the low, median and high market cap / TVL multiples, with thin categories weighted toward the global quartiles. Where a category has traded peers, its highest observed multiple sets the FDV / TVL ceiling. Each ranked protocol includes a costed farm plan.

## Run it

```sh
# Node 22.18+ and the unpacked token-radar-01 kit
KIT="${KIT:-../kit/token-radar-01-kit}"
SNAPSHOT="${SNAPSHOT:-$KIT/input/snapshot.json}"
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input "$SNAPSHOT"
node tools/check.mjs "$SNAPSHOT"
SNAPSHOT="$SNAPSHOT" node --test tests/
# Open out/dashboard/index.html in a browser.
# To recapture with Chrome on PATH, run: node tools/screenshot.mjs "$SNAPSHOT"
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
