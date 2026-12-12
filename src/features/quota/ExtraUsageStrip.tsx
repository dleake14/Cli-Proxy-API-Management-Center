import { useUsagePaceFeed } from './useUsagePaceFeed';
import { displayedExtraUsage, formatPct } from './extraUsage';

const COLORS = { avoid: '#e5484d', burn: '#f59e0b' } as const;

/** Compact card strip; renders nothing unless this provider displays. */
export function ExtraUsageStrip({ providerId }: { providerId: string }) {
  const { feed } = useUsagePaceFeed();
  const p = displayedExtraUsage(feed?.extra_usage).find((r) => r.id === providerId);
  if (!p) return null;
  const color = COLORS[p.goal];
  const pct = formatPct(p.usedPct);
  return (
    <div
      role="status"
      style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 8px',
        padding: '4px 8px', marginBottom: 6, borderLeft: `4px solid ${color}`, borderRadius: 4,
        background: `${color}33`, color, fontSize: 12, fontVariantNumeric: 'tabular-nums',
      }}
    >
      <span
        style={{
          background: color, color: '#1a1a1d', padding: '0 6px', borderRadius: 999,
          fontWeight: 700, fontSize: 11, whiteSpace: 'nowrap',
        }}
      >
        {p.test ? 'EXTRA TEST' : 'EXTRA'}
      </span>
      {p.stale && <span>stale</span>}
      {p.remainingLabel && <span>{`${p.remainingLabel}${p.enabled ? ' left' : ''}`}</span>}
      {pct && <span>{`${pct} used`}</span>}
    </div>
  );
}
