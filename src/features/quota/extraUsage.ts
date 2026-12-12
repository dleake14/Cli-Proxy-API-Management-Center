/** React-free parser for the `extra_usage` block of the Usage feed. */

export interface ExtraUsageProvider {
  id: string;
  name: string;
  goal: 'avoid' | 'burn';
  enabled: boolean;
  active: boolean;
  test: boolean;
  stale: boolean;
  since: string | null;
  remainingLabel: string | null;
  usedLabel: string | null;
  usedPct: number | null;
  nextStepPct: number | null;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Providers to show, Claude first. Empty when the block is absent or malformed. */
export function displayedExtraUsage(block: unknown): ExtraUsageProvider[] {
  const list = rec(block)?.providers;
  if (!Array.isArray(list)) return [];
  const out: ExtraUsageProvider[] = [];
  for (const raw of list) {
    const p = rec(raw);
    const id = p && str(p.id);
    if (!p || !id || p.display !== true) continue;
    const enabled = p.enabled !== false;
    out.push({
      id,
      name: str(p.name) ?? id,
      goal: p.goal === 'burn' ? 'burn' : 'avoid',
      enabled,
      active: p.active === true,
      test: p.test === true,
      stale: p.stale === true,
      since: str(p.since),
      remainingLabel: enabled ? str(p.remaining_label) : 'Off',
      usedLabel: str(p.used_label),
      usedPct: num(p.used_pct),
      nextStepPct: num(p.next_step_pct),
    });
  }
  return out.sort((a, b) => (a.id === 'claude' ? -1 : b.id === 'claude' ? 1 : 0));
}

export const formatPct = (v: number | null): string | null => (v === null ? null : `${v.toFixed(1)}%`);

export function sinceChicago(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d);
}
