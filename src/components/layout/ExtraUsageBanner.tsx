import { useEffect, useRef } from 'react';
import { useUsagePaceFeed } from '@/features/quota/useUsagePaceFeed';
import { displayedExtraUsage, formatPct, sinceChicago } from '@/features/quota/extraUsage';
import styles from './ExtraUsageBanner.module.scss';

const ROOT_CLASS = 'extra-usage-on';
const RED_CLASS = 'extra-usage-red';

export function ExtraUsageBanner() {
  const { feed } = useUsagePaceFeed();
  const rows = displayedExtraUsage(feed?.extra_usage);
  const ref = useRef<HTMLDivElement>(null);
  const on = rows.length > 0;
  const red = rows.some((r) => r.goal === 'avoid');

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle(ROOT_CLASS, on);
    root.classList.toggle(RED_CLASS, on && red);
    const el = ref.current;
    if (!on || !el) {
      root.style.removeProperty('--extra-banner-h');
      return;
    }
    const sync = () => root.style.setProperty('--extra-banner-h', `${el.offsetHeight}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.classList.remove(ROOT_CLASS, RED_CLASS);
      root.style.removeProperty('--extra-banner-h');
    };
  }, [on, red]);

  if (!on) return null;
  return (
    <>
      <div className={styles.frame} aria-hidden="true" />
      <div ref={ref} className={styles.banner} role="status">
        {rows.map((r) => {
          const since = sinceChicago(r.since);
          const used = [r.usedLabel ? `${r.usedLabel} used` : null, formatPct(r.usedPct)]
            .filter(Boolean)
            .join(' ');
          return (
            <div key={r.id} className={`${styles.row} ${r.goal === 'burn' ? styles.amber : styles.red}`}>
              <strong className={styles.name}>{r.name}</strong>
              <span className={styles.pill}><span>{r.test ? 'EXTRA TEST' : 'EXTRA'}</span></span>
              {r.stale && <span className={styles.pillAlt}>stale</span>}
              {r.remainingLabel && <span>{`${r.remainingLabel}${r.enabled ? ' left' : ''}`}</span>}
              {used && <span>{used}</span>}
              {since && <span>{`since ${since}`}</span>}
              {r.nextStepPct !== null && <span>{`next alert ${r.nextStepPct}%`}</span>}
            </div>
          );
        })}
      </div>
    </>
  );
}
