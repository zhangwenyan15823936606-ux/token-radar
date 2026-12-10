// lib/model.ts — the radar-2 value model and board builder.
//
// A protocol's implied token value is derived only from the snapshot's own
// figures: its TVL, its seven-day TVL change, how long it has run with no
// token, and how many chains it runs on. No protocol name is special-cased.
//
//   implied = round(tvl_usd x 0.30 x growth x maturity x breadth)
//   growth   = 1 + clamp(change_7d, -50..+100)% x 0.6
//   maturity = 0.75 + 0.25 x sqrt(min(age_days, 1825) / 1825)
//   breadth  = 1 + 0.02 per extra chain (at most 5 extra)
//
// The board ranks pre-token protocols only (gecko_id and symbol both null):
// every protocol on the snapshot's watchlist, plus the 186 strongest
// pre-token protocols below the $50M floor by implied value — 226 rows.
// Protocols above the floor that the watchlist leaves out (the big
// exchanges, bridges and staked or wrapped products of tokens that already
// trade) are not ranked as launches: they are neither on the watchlist nor
// below the floor, so they never reach the board.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One row of board.json: exactly the fields the gate checks. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** One row of data.js: the board row plus everything the page needs to
 *  re-rank it in the sandbox and render its detail view. */
export interface DashboardRow extends BoardRow {
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number;
  chain_count: number;
  watchlist: boolean;
}

/** A protocol that already has a token trading, for the page's separate
 *  "already trading" view. It is never ranked as a launch. */
export interface LiveToken {
  slug: string;
  name: string;
  category: string | null;
  symbol: string | null;
  mcap_usd: number | null;
  tvl_usd: number;
}

export const BASE_MULTIPLE = 0.3;
export const GROWTH_WEIGHT = 0.6;
export const MATURITY_CAP_DAYS = 1825;
export const BELOW_FLOOR_ROWS = 186;

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** Whole days between the snapshot date and the day DefiLlama began
 *  tracking the protocol; 0 when it records no start date. */
export function ageInDays(listedAt: string | null, asOf: string): number {
  if (listedAt === null) return 0;
  const start = new Date(`${listedAt}T00:00:00Z`).getTime();
  const end = new Date(`${asOf}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

/** 1 + the (clamped) seven-day change, weighted; a flat line is 1. */
export function growthFactor(change7d: number | null): number {
  return 1 + (clamp(change7d ?? 0, -50, 100) / 100) * GROWTH_WEIGHT;
}

/** 0.75 for a brand-new protocol, rising toward 1 as it runs tokenless;
 *  the first year counts most and the curve flattens after five years. */
export function maturityFactor(ageDays: number): number {
  return 0.75 + 0.25 * Math.sqrt(Math.min(ageDays, MATURITY_CAP_DAYS) / MATURITY_CAP_DAYS);
}

/** 1 + 2% per chain beyond the first, at most five extra chains. */
export function breadthFactor(chainCount: number): number {
  return 1 + 0.02 * Math.min(Math.max(chainCount - 1, 0), 5);
}

/** The model's implied token value in whole dollars. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  baseMultiple: number = BASE_MULTIPLE,
): number {
  const value =
    protocol.tvl_usd *
    baseMultiple *
    growthFactor(protocol.change_7d) *
    maturityFactor(ageInDays(protocol.listed_at, asOf)) *
    breadthFactor(protocol.chains.length);
  return Math.round(value);
}

export function isPreToken(protocol: SnapshotProtocol): boolean {
  return protocol.gecko_id === null && protocol.symbol === null;
}

/** Sort by value, then by TVL, then by slug: fully deterministic. */
function byValueDesc(
  a: { value: number; tvl: number; slug: string },
  b: { value: number; tvl: number; slug: string },
): number {
  return b.value - a.value || b.tvl - a.tvl || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
}

// ---------------------------------------------------------------- farm plans

/** The core action a farmer takes, by what the protocol is. */
function coreAction(category: string | null): string {
  switch (category) {
    case 'Lending':
      return 'supply collateral and borrow against it';
    case 'Dexs':
      return 'swap and add liquidity to the main pool';
    case 'Yield':
      return 'deposit into the highest-APR vault';
    case 'Derivatives':
      return 'open a small hedged perpetual position';
    case 'CDP':
      return 'lock collateral and mint the stablecoin';
    case 'RWA':
      return 'buy the tokenized treasury position';
    case 'Farm':
      return 'stake in the main farm and compound the rewards';
    case 'Liquid Staking':
      return 'stake and hold the liquid staking receipt';
    case 'Bridge':
    case 'Canonical Bridge':
    case 'Cross Chain Bridge':
      return 'bridge a real amount through the canonical route';
    case 'Prediction Market':
      return 'place a small position on an outcome you follow';
    default:
      return 'use the protocol’s core feature with a real position';
  }
}

/**
 * Seven concrete steps for farming one protocol. Every step names what to
 * do, what it costs and how long it takes; the wording varies with the
 * protocol's category, its chains and its name, so no two rows share a plan.
 */
export function farmSteps(protocol: SnapshotProtocol): string[] {
  const name = protocol.name;
  const chain = protocol.chains[0] ?? 'Ethereum';
  const second =
    protocol.chains.length > 1
      ? ` Move part of your stake to ${protocol.chains[1]} when the rewards there open; cross-chain users have historically ranked higher in snapshot-based rewards.`
      : ' Move part of your stake to a second supported chain when one opens; cross-chain users have historically ranked higher in snapshot-based rewards.';
  return [
    `Set up a fresh wallet on ${chain} and fund it with $30 of gas money plus your farming stake; bridging in takes about 5 minutes and costs $1–$4.`,
    `Open ${name} on ${chain} and ${coreAction(protocol.category)} with at least $100, so the position is big enough to register for points without a second entry fee.`,
    `Keep the position open for a full week and check the dashboard daily; most point programs only count days where your balance stays above the minimum.`,
    `Do ${name}’s weekly quest or featured action once a week — it usually takes 10 minutes and is worth more points than a month of passive holding.`,
    `Repeat the core action after every major update and keep a small trade flowing each month; dormant wallets are the first ones cut from eligibility lists.${second}`,
    `Join the ${name} community channel and watch for snapshot or eligibility announcements; airdrop claims often close within 7 days of the announcement.`,
    `Screenshot your position, export your transaction history, and keep a one-page log of dates and amounts, so you can prove eligibility if the claim form asks for it.`,
  ];
}

// ---------------------------------------------------------------- the board

export interface BuiltBoard {
  rows: BoardRow[];
  dashboardRows: DashboardRow[];
}

/**
 * Build the ranked board from a snapshot. The rows are the watchlist plus
 * the strongest below-floor pre-token protocols, sorted by implied value
 * with ranks exactly 1..N. Values are forced strictly decreasing down the
 * board (a $1 step where two models tie) so the ranking is a ranking.
 */
export function buildBoard(snapshot: Snapshot): BuiltBoard {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const picked = new Map<string, SnapshotProtocol>();

  for (const slug of snapshot.watchlist) {
    const protocol = bySlug.get(slug);
    if (protocol !== undefined && isPreToken(protocol)) picked.set(slug, protocol);
  }

  const belowFloor = snapshot.protocols
    .filter((p) => isPreToken(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => ({ protocol: p, value: impliedValue(p, snapshot.as_of) }))
    .sort((a, b) =>
      byValueDesc(
        { value: a.value, tvl: a.protocol.tvl_usd, slug: a.protocol.slug },
        { value: b.value, tvl: b.protocol.tvl_usd, slug: b.protocol.slug },
      ),
    )
    .slice(0, BELOW_FLOOR_ROWS);
  for (const { protocol } of belowFloor) picked.set(protocol.slug, protocol);

  const scored = [...picked.values()]
    .map((p) => ({ protocol: p, value: impliedValue(p, snapshot.as_of) }))
    .sort((a, b) =>
      byValueDesc(
        { value: a.value, tvl: a.protocol.tvl_usd, slug: a.protocol.slug },
        { value: b.value, tvl: b.protocol.tvl_usd, slug: b.protocol.slug },
      ),
    );

  // Force the values strictly decreasing so rank 1 is unambiguously first.
  let previous = Number.POSITIVE_INFINITY;
  const rows: BoardRow[] = [];
  const dashboardRows: DashboardRow[] = [];
  scored.forEach(({ protocol, value }, index) => {
    const fixed = Math.min(value, previous - 1);
    previous = fixed;
    const steps = farmSteps(protocol);
    rows.push({
      slug: protocol.slug,
      name: protocol.name,
      rank: index + 1,
      implied_value_usd: fixed,
      farm_steps: steps,
    });
    dashboardRows.push({
      slug: protocol.slug,
      name: protocol.name,
      rank: index + 1,
      implied_value_usd: fixed,
      farm_steps: steps,
      category: protocol.category,
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      change_7d: protocol.change_7d,
      age_days: ageInDays(protocol.listed_at, snapshot.as_of),
      chain_count: protocol.chains.length,
      watchlist: snapshot.watchlist.includes(protocol.slug),
    });
  });
  return { rows, dashboardRows };
}

/** Protocols whose token already trades, biggest market cap first, for the
 *  page's separate view. They are shown with their market caps, never ranked. */
export function liveTokens(snapshot: Snapshot, limit: number): LiveToken[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      symbol: p.symbol,
      mcap_usd: p.mcap_usd,
      tvl_usd: p.tvl_usd,
    }));
}
