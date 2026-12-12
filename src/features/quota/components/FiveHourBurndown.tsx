/**
 * Five-hour burn-down for Gemini and Muse, shown under the Quota windows lanes
 * in the 5-hour view.
 *
 * Data is the `five_hour` block of the Usage feed. A missing feed, a feed
 * error, a track without readings and an idle window are each shown as such;
 * none is turned into 0% used or 100% remaining. Muse's reset time is an
 * estimate and is labelled so.
 */

import { useTranslation } from 'react-i18next';
import { useNow } from '@/hooks/useNow';
import { HOUR_MS } from '@/utils/time/durations';
import { useUsagePaceFeed } from '../useUsagePaceFeed';
import { buildFiveHourView } from '../fiveHour';
import type { FiveHourTrack, FiveHourView } from '../fiveHour';
import styles from './FiveHourBurndown.module.scss';

const TIME_ZONE = 'America/Chicago';
const CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
  hour12: false,
});
const STAMP = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: false,
});

const clock = (ms: number | string | null | undefined) => {
  const value = typeof ms === 'string' ? Date.parse(ms) : ms;
  return value == null || !Number.isFinite(value) ? 'n/a' : CLOCK.format(new Date(value));
};
const stamp = (ms: number | string | null | undefined) => {
  const value = typeof ms === 'string' ? Date.parse(ms) : ms;
  return value == null || !Number.isFinite(value) ? 'n/a' : STAMP.format(new Date(value)).replace(',', '');
};
const duration = (minutes: number | null) => {
  if (minutes === null || !Number.isFinite(minutes)) return 'n/a';
  const abs = Math.abs(Math.round(minutes));
  return `${minutes < 0 ? '-' : ''}${Math.floor(abs / 60)}h ${String(abs % 60).padStart(2, '0')}m`;
};
const tokens = (n: number | undefined) => {
  if (typeof n !== 'number') return 'n/a';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(n);
};
const toneForRemaining = (remaining: number | null) =>
  remaining === null ? undefined : remaining <= 10 ? 'bad' : remaining <= 30 ? 'warn' : 'ok';

const W = 520;
const H = 140;
const PAD = { l: 30, r: 22, t: 8, b: 18 };

function Chart({ track, view, nowMs }: { track: FiveHourTrack; view: FiveHourView; nowMs: number }) {
  if (view.startMs === null || view.endMs === null) return null;
  const start = view.startMs;
  const end = view.endMs;
  const x = (at: number) => PAD.l + ((at - start) / (end - start)) * (W - PAD.l - PAD.r);
  const y = (remaining: number) => PAD.t + ((100 - remaining) / 100) * (H - PAD.t - PAD.b);
  const inside = view.points.filter((p) => p.atMs >= start && p.atMs <= end);
  const line = inside.map((p) => `${x(p.atMs).toFixed(1)},${y(p.remaining).toFixed(1)}`).join(' ');
  const nowX = Math.max(PAD.l, Math.min(W - PAD.r, x(nowMs)));
  const hours = Array.from({ length: 6 }, (_, i) => start + i * HOUR_MS).filter((at) => at <= end + 1);
  return (
    <svg className={styles.chart} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={track.name}>
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line className={styles.gridLine} x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} />
          <text className={styles.axisText} x={PAD.l - 4} y={y(v) + 3} textAnchor="end">
            {v}
          </text>
        </g>
      ))}
      {hours.map((at) => (
        <g key={at}>
          <line className={styles.gridLine} x1={x(at)} x2={x(at)} y1={PAD.t} y2={H - PAD.b} />
          <text className={styles.axisText} x={x(at)} y={H - 5} textAnchor="middle">
            {clock(at)}
          </text>
        </g>
      ))}
      <line className={styles.ideal} x1={x(start)} y1={y(100)} x2={x(end)} y2={y(0)} />
      {inside.length > 1 && <polyline points={line} fill="none" stroke={track.color} strokeWidth={2} />}
      {view.projection && (
        <line
          x1={x(view.projection.fromMs)}
          y1={y(view.projection.fromRemaining)}
          x2={x(view.projection.toMs)}
          y2={y(view.projection.toRemaining)}
          stroke={track.color}
          strokeWidth={1.5}
          strokeDasharray="3 3"
          opacity={0.7}
        />
      )}
      <line className={styles.nowLine} x1={nowX} x2={nowX} y1={PAD.t} y2={H - PAD.b} />
    </svg>
  );
}

function TrackCard({ track, nowMs }: { track: FiveHourTrack; nowMs: number }) {
  const { t } = useTranslation();
  const view = buildFiveHourView(track, nowMs);
  const estimated = track.reset_basis === 'estimated';
  const tone = track.hit ? 'bad' : toneForRemaining(view.remaining);
  const state = !track.ok
    ? t('quota_management.five_hour_no_readings', { defaultValue: 'no readings' })
    : !view.open
      ? t('quota_management.five_hour_idle', { defaultValue: 'idle' })
      : track.hit
        ? t('quota_management.five_hour_hit', { defaultValue: 'limit hit' })
        : t('quota_management.five_hour_open', { defaultValue: 'open' });
  const emptyAt = track.hit
    ? t('quota_management.five_hour_now', { defaultValue: 'now' })
    : view.emptyAtMs !== null
      ? `${clock(view.emptyAtMs)} CT`
      : view.open
        ? t('quota_management.five_hour_not_before_reset', { defaultValue: 'not before reset' })
        : 'n/a';
  const history = track.history ?? [];

  return (
    <section className={styles.card} data-five-hour={track.key} aria-label={track.name}>
      <div className={styles.head}>
        <span className={styles.dot} style={{ background: track.color }} />
        <span className={styles.name}>{track.name}</span>
        <span className={styles.pill} data-tone={track.ok ? (view.open ? tone : undefined) : 'warn'}>
          {state}
        </span>
        {view.stale && (
          <span className={styles.pill} data-tone="warn">
            {t('quota_management.five_hour_old', {
              defaultValue: 'reading {{minutes}}m old',
              minutes: Math.round(track.age_min ?? 0),
            })}
          </span>
        )}
      </div>

      {track.ok && (
        <dl className={styles.stats}>
          <div className={styles.stat}>
            <dt className={styles.k}>{t('quota_management.five_hour_remaining', { defaultValue: 'Remaining' })}</dt>
            <dd className={styles.v} data-tone={tone}>
              {view.remaining === null ? 'n/a' : `${view.remaining.toFixed(1)}%`}
            </dd>
            <dd className={styles.s}>{`${track.method ?? 'n/a'} ${stamp(track.read_at)} CT`}</dd>
          </div>
          <div className={styles.stat}>
            <dt className={styles.k}>{t('quota_management.five_hour_resets', { defaultValue: 'Resets' })}</dt>
            <dd className={styles.v}>{view.open ? `${clock(view.endMs)} CT` : 'n/a'}</dd>
            <dd className={styles.s}>
              {view.open
                ? estimated
                  ? t('quota_management.five_hour_estimated', { defaultValue: 'estimated' })
                  : 'api'
                : t('quota_management.five_hour_no_window', { defaultValue: 'no open window' })}
            </dd>
          </div>
          <div className={styles.stat}>
            <dt className={styles.k}>{t('quota_management.five_hour_left', { defaultValue: 'Left' })}</dt>
            <dd className={styles.v}>{view.open ? duration(view.leftMin) : 'n/a'}</dd>
            <dd className={styles.s}>
              {view.open
                ? t('quota_management.five_hour_opened', { defaultValue: 'opened {{time}}', time: clock(view.startMs) })
                : ''}
            </dd>
          </div>
          <div className={styles.stat}>
            <dt className={styles.k}>{t('quota_management.five_hour_burn', { defaultValue: 'Burn' })}</dt>
            <dd className={styles.v}>
              {view.open && typeof track.rate === 'number' ? `${track.rate.toFixed(1)}%/h` : 'n/a'}
            </dd>
            <dd className={styles.s}>
              {t('quota_management.five_hour_burn_basis', { defaultValue: 'last 20 min, estimate' })}
            </dd>
          </div>
          <div className={styles.stat}>
            <dt className={styles.k}>{t('quota_management.five_hour_empty_at', { defaultValue: 'Empty at' })}</dt>
            <dd
              className={styles.v}
              data-tone={track.hit ? 'bad' : view.emptyAtMs !== null ? 'warn' : undefined}
             
            >
              {emptyAt}
            </dd>
            <dd className={styles.s}>{t('quota_management.five_hour_estimate', { defaultValue: 'estimate' })}</dd>
          </div>
          <div className={styles.stat}>
            <dt className={styles.k}>{t('quota_management.five_hour_tokens', { defaultValue: 'Tokens' })}</dt>
            <dd className={styles.v}>{view.open ? tokens(track.tokens) : 'n/a'}</dd>
            <dd className={styles.s}>
              {view.open ? `${track.events ?? 0} turns, ${track.source}` : track.source}
            </dd>
          </div>
          <div className={styles.stat}>
            <dt className={styles.k}>{t('quota_management.five_hour_hits_7d', { defaultValue: 'Hits 7d' })}</dt>
            <dd className={styles.v}>{track.hits_7d ?? 0}</dd>
            <dd className={styles.s}>
              {t('quota_management.five_hour_of_windows', {
                defaultValue: 'of {{count}} windows',
                count: track.windows_7d ?? 0,
              })}
            </dd>
          </div>
          <div className={styles.stat}>
            <dt className={styles.k}>{t('quota_management.five_hour_hits_30d', { defaultValue: 'Hits 30d' })}</dt>
            <dd className={styles.v}>{track.hits_30d ?? 0}</dd>
            <dd className={styles.s}>{t('quota_management.five_hour_30_days', { defaultValue: '30 days' })}</dd>
          </div>
        </dl>
      )}

      {view.open && <Chart track={track} view={view} nowMs={nowMs} />}

      {history.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{t('quota_management.five_hour_col_opened', { defaultValue: 'Opened (CT)' })}</th>
              <th>{t('quota_management.five_hour_col_closed', { defaultValue: 'Closed (CT)' })}</th>
              <th className={styles.num}>{t('quota_management.five_hour_col_peak', { defaultValue: 'Peak used' })}</th>
              <th className={styles.barCol} />
              <th className={styles.num}>{t('quota_management.five_hour_col_to_peak', { defaultValue: 'To peak' })}</th>
              <th className={styles.num}>{t('quota_management.five_hour_tokens', { defaultValue: 'Tokens' })}</th>
            </tr>
          </thead>
          <tbody>
            {history.map((row) => (
              <tr key={row.start}>
                <td>{stamp(row.start)}</td>
                <td>{clock(row.end)}</td>
                <td className={`${styles.num} ${row.hit ? styles.hit : ''}`}>{`${row.peak.toFixed(0)}%`}</td>
                <td className={styles.barCol}>
                  <div className={styles.bar}>
                    <i style={{ width: `${Math.min(100, row.peak)}%` }} data-hit={row.hit ? 1 : 0} />
                  </div>
                </td>
                <td className={styles.num}>{duration(row.to_peak_min)}</td>
                <td className={styles.num}>{tokens(row.tokens)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function FiveHourBurndown({ now: nowProp }: { now?: number }) {
  const { t } = useTranslation();
  const tick = useNow(nowProp === undefined);
  const nowMs = nowProp ?? tick;
  const { feed, error } = useUsagePaceFeed();
  const block = feed?.five_hour;

  if (!block) {
    return (
      <div className={styles.empty} role="status">
        {error || !feed
          ? t('quota_management.five_hour_feed_unreachable', {
              defaultValue: 'Usage feed unreachable. No 5-hour burn-down to show.',
            })
          : t('quota_management.five_hour_feed_missing', {
              defaultValue: 'The Usage feed carries no 5-hour data.',
            })}
      </div>
    );
  }
  return (
    <>
      {block.error && (
        <div className={styles.empty} role="status">
          {t('quota_management.five_hour_feed_error', {
            defaultValue: '5-hour data failed on the Usage server: {{error}}',
            error: block.error,
          })}
        </div>
      )}
      <div className={styles.panel}>
        {block.tracks.map((track) => (
          <TrackCard key={track.key} track={track} nowMs={nowMs} />
        ))}
      </div>
    </>
  );
}
