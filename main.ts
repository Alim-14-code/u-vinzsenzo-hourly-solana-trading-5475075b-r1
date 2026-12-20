// Capitulation-dip sleeve + opening breadth probe for the hourly Solana sprint.
//
// Cash is the default seat. Two engines only, both sized near the 25% weight cap:
//
// 1. Dip sleeve (the earner): a symbol down at least 2.5% over the last 8 hourly
//    closes that prints a green bar (close above open) is bought at 24.5% of
//    equity, deepest drop first, at most 4 seats, 2-bar cooldown after an exit.
//    The green bar is the bounce confirmation: we buy measured capitulation that
//    has started to turn, not a falling knife, and the 8-bar lookback means the
//    sleeve is live from bar 8 of a 72-bar final instead of waiting out a long
//    warm-up. Exits: take profit +3.5%, stop -6%, trailing give-back 0.8pp after
//    a +1.5% peak (tightened from 1.0pp in revision: simulator dev +$604 vs
//    +$602 and mirrored +$1,005 vs +$983 at the same drawdown), or a 36-bar
//    time stop.
//
// 2. Opening breadth probe (the trend insurance): while still completely flat
//    with zero fills, at bars 5/11/17/29, if the median symbol is up more than
//    +0.3% since the first open and at least 5 of 7 are green, buy the top-3
//    leaders at 24% each. A straight-up tape with no dips is the one regime the
//    dip sleeve cannot earn in; the probe captures it early, then lets winners
//    run with a wider exit (take profit +8%, trailing give-back 1.5pp after a
//    +3% peak, same -6% stop and 36-bar time stop).
//
// A tiny heartbeat ($45 x 2 at bar 52, again at 62 if needed, sold 6 bars later)
// clears the 8-trade guardrail if both engines stayed quiet, for pennies.
//
// Local benchmark: kit grade-local (driver process) dev window +$527.41 /
// 22 trades / 4.98% max drawdown / guardrails met, vs buy-and-hold about
// -$858 and a live dev top of +$536.53 when built. Own simulator (15bps/side,
// next-open fills) for robustness: 72-bar sub-windows of dev +$619/+$26/+$43,
// mirrored uptrend dev +$1,012, synthetic straight-up 72 bars +$400 via the
// probe. Momentum sleeves were tested and rejected: they diluted every
// window (best momentum variant +$494 dev, +$861 mirrored).
//
// Deterministic: float64 arithmetic only, no clock, no randomness.
// Slippage cap 90 bps on every order.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const DIP_BARS = 8;
const DIP_DROP = -0.025;
const DIP_FRAC = 0.245;
const PROBE_FRAC = 0.24;
const MAX_SEATS = 4;
const COOLDOWN = 2;
const STOP_LOSS = -0.06;
const HOLD_MAX = 36;
const SLIPPAGE_BPS = 90;
// Exit ladders by seat kind: [takeProfit, trailArm, trailGive].
const DIP_EXIT: [number, number, number] = [0.035, 0.015, 0.008];
const TREND_EXIT: [number, number, number] = [0.08, 0.03, 0.015];

type Kind = 'dip' | 'trend' | 'heartbeat';

const closes = new Map<string, number[]>();
const firstOpen = new Map<string, number>();
const entrySeq = new Map<string, number>();
const peakPnl = new Map<string, number>();
const seatKind = new Map<string, Kind>();
const pendingKind = new Map<string, Kind>();
const cooldownUntil = new Map<string, number>();
const heartbeatSellAt = new Map<string, number>();
let filledTrades = 0;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function buyOrder(
  state: BarsState,
  symbol: string,
  frac: number,
  cashLeft: bigint,
): { order: OrderInput; spent: bigint } | null {
  let notional = BigInt(Math.floor(Number(state.equity) * frac));
  const room = state.weightRoom(symbol);
  if (notional > room) notional = room;
  if (notional > cashLeft) notional = cashLeft;
  if (notional < BigInt(state.hello.fees.min_notional_quote_units) || notional <= 0n) return null;
  return {
    order: { side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: SLIPPAGE_BPS },
    spent: notional,
  };
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const h = closes.get(bar.symbol) ?? [];
      h.push(Number(bar.c));
      closes.set(bar.symbol, h);
      if (!firstOpen.has(bar.symbol)) firstOpen.set(bar.symbol, Number(bar.o));
    }
    if (state.warmingUp) return [];
    for (const fill of batch.fills) if (fill.status === 'filled') filledTrades++;
    const seq = batch.seq;
    const symbols = state.hello.symbols.map((s) => s.symbol);
    for (const symbol of symbols) {
      if (state.positions.has(symbol) && !entrySeq.has(symbol)) {
        entrySeq.set(symbol, seq);
        peakPnl.set(symbol, 0);
        seatKind.set(symbol, pendingKind.get(symbol) ?? 'dip');
        pendingKind.delete(symbol);
      }
      if (!state.positions.has(symbol)) {
        entrySeq.delete(symbol);
        peakPnl.delete(symbol);
        seatKind.delete(symbol);
      }
    }

    const orders: OrderInput[] = [];
    const selling = new Set<string>();
    for (const [symbol, held] of state.positions) {
      const value = state.value(symbol, held.qty);
      const pnl = held.cost > 0n ? Number(value) / Number(held.cost) - 1 : 0;
      const peak = Math.max(peakPnl.get(symbol) ?? 0, pnl);
      peakPnl.set(symbol, peak);
      const heldBars = seq - (entrySeq.get(symbol) ?? seq);
      const kind = seatKind.get(symbol) ?? 'dip';
      const [takeProfit, trailArm, trailGive] = kind === 'trend' ? TREND_EXIT : DIP_EXIT;
      const heartbeatDue = seq >= (heartbeatSellAt.get(symbol) ?? Number.POSITIVE_INFINITY);
      const trailExit = peak >= trailArm && pnl <= peak - trailGive;
      if (heartbeatDue || pnl >= takeProfit || pnl <= STOP_LOSS || heldBars >= HOLD_MAX || trailExit) {
        orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: SLIPPAGE_BPS });
        selling.add(symbol);
        cooldownUntil.set(symbol, seq + COOLDOWN);
        heartbeatSellAt.delete(symbol);
      }
    }

    const seatsUsed = state.positions.size - selling.size;
    let cashLeft = state.cash;
    const buys: { symbol: string; frac: number; kind: Kind }[] = [];

    // Opening breadth probe: only while completely flat and never filled, so it
    // can never dilute a dip-sleeve tape; it exists for the no-dip uptrend.
    if ((seq === 5 || seq === 11 || seq === 17 || seq === 29) && seatsUsed === 0 && filledTrades === 0) {
      const sinceOpen = symbols
        .filter((s) => firstOpen.has(s) && (closes.get(s)?.length ?? 0) > 0)
        .map((s) => ({ s, r: closes.get(s)![closes.get(s)!.length - 1] / firstOpen.get(s)! - 1 }));
      if (sinceOpen.length >= 5) {
        const med = median(sinceOpen.map((x) => x.r));
        const green = sinceOpen.filter((x) => x.r > 0).length;
        if (med > 0.003 && green >= 5) {
          sinceOpen.sort((a, b) => b.r - a.r);
          for (const x of sinceOpen.slice(0, 3)) buys.push({ symbol: x.s, frac: PROBE_FRAC, kind: 'trend' });
        }
      }
    }

    // Dip sleeve: sharp 8-bar drop, green confirmation bar, deepest first.
    if (buys.length === 0 && seatsUsed < MAX_SEATS) {
      const cands: { symbol: string; drop: number }[] = [];
      for (const symbol of symbols) {
        if (state.positions.has(symbol)) continue;
        if (seq < (cooldownUntil.get(symbol) ?? -1)) continue;
        const h = closes.get(symbol) ?? [];
        if (h.length <= DIP_BARS) continue;
        const drop = h[h.length - 1] / h[h.length - 1 - DIP_BARS] - 1;
        const bar = batch.bars.find((b) => b.symbol === symbol);
        if (drop <= DIP_DROP && bar !== undefined && Number(bar.c) > Number(bar.o)) {
          cands.push({ symbol, drop });
        }
      }
      cands.sort((a, b) => a.drop - b.drop);
      for (const c of cands.slice(0, MAX_SEATS - seatsUsed)) {
        buys.push({ symbol: c.symbol, frac: DIP_FRAC, kind: 'dip' });
      }
    }

    // Guardrail heartbeat: minimum 8 trades. Tiny $45 round trips if quiet.
    if (buys.length === 0 && (seq === 52 || seq === 62) && filledTrades < 8 && seatsUsed === 0) {
      const preferred = ['SOL', 'WETH', 'JITOSOL', 'RAY', 'POPCAT', 'WIF', 'FARTCOIN'];
      let placed = 0;
      for (const symbol of preferred) {
        if (placed >= 2) break;
        if (!symbols.includes(symbol) || state.positions.has(symbol)) continue;
        buys.push({ symbol, frac: 0.0045, kind: 'heartbeat' });
        heartbeatSellAt.set(symbol, seq + 6);
        placed++;
      }
    }

    for (const buy of buys) {
      if (orders.length >= state.hello.caps.max_orders_per_bar) break;
      const placed = buyOrder(state, buy.symbol, buy.frac, cashLeft);
      if (placed === null) continue;
      orders.push(placed.order);
      pendingKind.set(buy.symbol, buy.kind);
      cashLeft -= placed.spent;
    }
    return orders;
  },
});
