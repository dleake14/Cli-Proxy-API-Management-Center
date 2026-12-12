/**
 * Five-hour limit data for Gemini and Muse, read from the `five_hour` block of
 * the Usage feed (`/quota-windows-data`, Usage `quota/five_hour.py`).
 *
 * Gemini's window end is the provider API's own reset time. Muse publishes no
 * reset time, so Usage estimates it: a window opens at the first non-zero
 * reading after a reset and ends five hours later. The block carries which of
 * the two applies (`reset_basis`); this module never derives a reset itself.
 *
 * React-free and clock-injected. Display only.
 */

import { HOUR_MS, MINUTE_MS } from '@/utils/time/durations';

export interface FiveHourHistoryRow {
  start: string;
  end: string;
  /** Peak used percent inside the window. */
  peak: number;
  to_peak_min: number;
  tokens: number;
  hit: boolean;
}

export interface FiveHourTrack {
  key: string;
  name: string;
  color: string;
  /** Ledger source the token count comes from. */
  source: string;
  reset_basis: 'api' | 'estimated';
  ok: boolean;
  read_at?: string;
  method?: string;
  used?: number;
  age_min?: number;
  state?: 'open' | 'idle';
  start?: string | null;
  end?: string | null;
  rate?: number | null;
  limit_eta?: string | null;
  hit?: boolean;
  tokens?: number;
  events?: number;
  /** Used percent over time inside the open window. */
  series?: [string, number][];
  history?: FiveHourHistoryRow[];
  hits_7d?: number;
  hits_30d?: number;
  windows_7d?: number;
}

export interface FiveHourFeed {
  now?: string;
  window_hours?: number;
  error?: string;
  tracks: FiveHourTrack[];
}

/** A reading older than this is shown as old, never as current. */
export const FIVE_HOUR_STALE_MIN = 15;

export function isFiveHourFeed(value: unknown): value is FiveHourFeed {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { tracks?: unknown }).tracks)
  );
}

function ms(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface FiveHourView {
  open: boolean;
  startMs: number | null;
  endMs: number | null;
  /** Minutes until the window closes; negative once it has passed. */
  leftMin: number | null;
  remaining: number | null;
  /** Points of remaining percent over time, oldest first. */
  points: { atMs: number; remaining: number }[];
  /** Projection of the last point at the recent burn, clipped to the window. */
  projection: { fromMs: number; toMs: number; fromRemaining: number; toRemaining: number } | null;
  /** Empty-at estimate, only when it lands before the window closes. */
  emptyAtMs: number | null;
  stale: boolean;
}

export function buildFiveHourView(track: FiveHourTrack, nowMs: number): FiveHourView {
  const startMs = ms(track.start);
  const endMs = ms(track.end);
  const open = track.ok && track.state === 'open' && startMs !== null && endMs !== null;
  const used = typeof track.used === 'number' && Number.isFinite(track.used) ? track.used : null;
  const points = (track.series ?? [])
    .map(([at, value]) => ({ atMs: Date.parse(at), remaining: 100 - value }))
    .filter((p) => Number.isFinite(p.atMs) && Number.isFinite(p.remaining));
  const last = points.length > 0 ? points[points.length - 1] : null;
  const rate = typeof track.rate === 'number' && Number.isFinite(track.rate) ? track.rate : null;

  let projection: FiveHourView['projection'] = null;
  let emptyAtMs: number | null = null;
  if (open && last && rate !== null && rate > 0 && last.remaining > 0 && endMs !== null) {
    const toEmptyMs = last.atMs + (last.remaining / rate) * HOUR_MS;
    const toMs = Math.min(endMs, toEmptyMs);
    projection = {
      fromMs: last.atMs,
      toMs,
      fromRemaining: last.remaining,
      toRemaining: Math.max(0, last.remaining - rate * ((toMs - last.atMs) / HOUR_MS)),
    };
    if (toEmptyMs < endMs) emptyAtMs = toEmptyMs;
  }

  return {
    open,
    startMs,
    endMs,
    leftMin: open && endMs !== null ? (endMs - nowMs) / MINUTE_MS : null,
    remaining: used === null ? null : Math.max(0, 100 - used),
    points,
    projection,
    emptyAtMs,
    stale: typeof track.age_min === 'number' && track.age_min > FIVE_HOUR_STALE_MIN,
  };
}
