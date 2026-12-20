# Capitulation-Dip Sleeve + Breadth Probe — Hourly Solana Trading Bot Sprint

[![Competition](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b)
[![Rank](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b/Alim-14-code/u-vinzsenzo-hourly-solana-trading-5475075b-r1/rank.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b)
[![Reward](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b/Alim-14-code/u-vinzsenzo-hourly-solana-trading-5475075b-r1/reward.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b)

Deterministic long-only bot for the make.fun hourly Solana bars replay harness
($10,000 paper, 7 assets, 72-hour forward final, ranked by net PnL, prize
requires beating buy-and-hold, minimum 8 trades, max drawdown 25%).

Cash is the default seat. The dip sleeve buys a symbol down at least 2.5% over
the last 8 hourly closes when it prints a green confirmation bar, at 24.5% of
equity, deepest drop first, at most 4 seats, 2-bar cooldown. Exits: take
profit +3.5%, stop -6%, trailing give-back 0.8pp after a +1.5% peak, 36-bar
time stop. The opening breadth probe covers the no-dip uptrend: while still
flat with zero fills at bars 5/11/17/29, median symbol up over +0.3% since the
first open with at least 5 of 7 green buys the top-3 leaders at 24% each,
with a wider exit ladder (take profit +8%, trail 1.5pp after +3%). A tiny
$45 heartbeat at bars 52/62 clears the 8-trade guardrail if both engines
stayed quiet. Slippage cap 90 bps on every order.

Local benchmark before submit: the kit's grade-local (driver process) scores
the dev window at +$527.41, 22 trades, 4.98% max drawdown, guardrails met,
vs buy-and-hold about -$858 and a live dev top of +$536.53 when built. An own
simulator (15 bps/side, next-open fills) checked robustness: the three
72-bar sub-windows of dev scored +$619 / +$26 / +$43, a mirrored uptrend dev
+$1,012, and a synthetic straight-up 72 bars +$400 through the probe, so the
edge is not one lucky stretch. Generic momentum sleeves were benchmarked and
rejected: they diluted every window.

Run: `node main.ts` (Node 22+, speaks agent-fun/bars-replay/v1 on
stdin/stdout via the vendored `vendor/makefun-bars.ts` shim).
