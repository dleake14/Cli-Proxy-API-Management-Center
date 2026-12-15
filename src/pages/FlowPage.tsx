import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  clock,
  compact,
  loadFeed,
  money,
  points,
  signed,
  span,
  WINDOWS,
  type Feed,
  type Path,
} from '@/features/flow/data';
import { Sankey } from '@/features/flow/Sankey';
import { hits, isolate, type Pick } from '@/features/flow/sankey';
import styles from './FlowPage.module.scss';

const chartHeight = () => Math.round(Math.min(Math.max(window.innerHeight - 260, 460), 900));
const crumb = (p: Pick) => p.filter((v) => v !== null).join(' › ');

function Rows({
  title,
  rows,
  total,
  label,
  onPick,
}: {
  title: string;
  rows: [string, number][];
  total: number;
  label: (v: number) => string;
  onPick: (name: string) => void;
}) {
  const max = rows[0]?.[1] || 1;
  return (
    <div className={styles.rows}>
      <div className={styles.rowsHead}>{title}</div>
      {rows.slice(0, 10).map(([name, v]) => (
        <button key={name} className={styles.row} onClick={() => onPick(name)}>
          <span className={styles.rowName}>{name}</span>
          <span className={styles.track}>
            <span style={{ width: (v / max) * 100 + '%' }} />
          </span>
          <b>{label(v)}</b>
          <span className={styles.share}>{Math.round((v / (total || 1)) * 100)}%</span>
        </button>
      ))}
      {rows.length > 10 && <div className={styles.more}>+{rows.length - 10}</div>}
    </div>
  );
}

export function FlowPage() {
  const { t } = useTranslation();
  const [lane, setLane] = useState('');
  const [mins, setMins] = useState(0);
  const [tokens, setTokens] = useState(false);
  const [mark, setMark] = useState(false);
  const [pick, setPick] = useState<Pick>();
  const [focus, setFocus] = useState<Pick>();
  const [loaded, setLoaded] = useState<{ key: string; feed: Feed }>();
  const [failure, setFailure] = useState('');
  const [height, setHeight] = useState(chartHeight);
  useEffect(() => {
    const resize = () => setHeight(chartHeight());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const win = mins;
  const byTokens = tokens && !lane;
  const key = lane + ':' + win + (byTokens ? ':t' : '');
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function refresh() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const next = await loadFeed(lane, win, controller.signal, byTokens);
        if (!controller.signal.aborted) {
          setLoaded({ key, feed: next });
          setFailure('');
        }
      } catch {
        if (!controller.signal.aborted) setFailure(lane || 'api');
      } finally {
        busy = false;
      }
    }
    void refresh();
    const timer = setInterval(refresh, win && win <= 30 ? 30000 : 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [lane, win, key, byTokens]);
  const feed = loaded?.key === key ? loaded.feed : undefined;
  const weekly = !!lane;
  const label = useCallback(
    (v: number) => (weekly ? points(v) : byTokens ? compact(Math.round(v)) : money(v)),
    [weekly, byTokens]
  );
  const shown = useMemo(() => (feed ? isolate(feed.paths, focus) : []), [feed, focus]);
  const shownTotal = shown.reduce((a, p) => a + p[3], 0);
  const persistent = shown.reduce((a, p) => a + Math.min(p[4] ?? 0, p[3]), 0);
  const dayTotal = feed ? feed.paths.reduce((a, p) => a + p[3], 0) : 0;
  const picked = pick ? shown.filter((p) => hits(p, pick)) : shown;
  const pickedTotal = picked.reduce((a, p) => a + p[3], 0);
  const meter = feed?.meters.find((m) => m.lane === lane);
  const kpi = feed?.kpi;

  function select(next: string, byTok = false) {
    setPick(undefined);
    setFocus(undefined);
    setLane(next);
    setTokens(byTok);
  }
  function choose(next: number) {
    setPick(undefined);
    setFocus(undefined);
    setMins(next);
  }
  function group(dim: number, list: Path[]) {
    const out = new Map<string, number>();
    for (const p of list) out.set(p[dim] as string, (out.get(p[dim] as string) ?? 0) + p[3]);
    return [...out].sort((a, b) => b[1] - a[1]);
  }
  const dims = pick ? [0, 1, 2].filter((i) => pick[i] === null) : [];
  const dimName = [t('flow.provider'), t('flow.model'), t('flow.project')];
  const narrow = (dim: number, name: string) => {
    const next: Pick = pick ? [...pick] : [null, null, null];
    next[dim] = name;
    setPick(next);
  };

  return (
    <section className={styles.page}>
      <div className={styles.controls}>
        <button aria-pressed={!lane && !tokens} onClick={() => select('')}>
          {t('flow.price')}
        </button>
        <button aria-pressed={byTokens} onClick={() => select('', true)}>
          {t('flow.tokens', 'Tokens')}
        </button>
        <button aria-pressed={!!lane} onClick={() => select(lane || 'claude')}>
          {t('flow.quota')}
        </button>
        <button
          aria-pressed={mark}
          title={t('flow.persistentTip', 'Sessions running 60+ min')}
          onClick={() => setMark(!mark)}
        >
          {t('flow.persistent', 'Persistent')}{' '}
          <b>{feed && shownTotal ? Math.round((persistent / shownTotal) * 100) + '%' : '—'}</b>
        </button>
        {kpi && !kpi.window && (
          <span className={styles.stamp}>{kpi.label.replace(/^\w+ /, '')}</span>
        )}
      </div>
      <div className={`${styles.controls} ${styles.span}`}>
        {WINDOWS.map((m) => (
          <button key={m} aria-pressed={mins === m} onClick={() => choose(m)}>
            {m ? span(m) : t('flow.today')}
          </button>
        ))}
      </div>
      {lane && (
        <div className={styles.controls}>
          {(feed ?? loaded?.feed)?.meters.map((m) => (
            <button key={m.lane} aria-pressed={lane === m.lane} onClick={() => select(m.lane)}>
              {m.name} <b>{m.value === null ? '—' : points(m.value)}</b>
            </button>
          ))}
        </div>
      )}
      {failure && <p role="status">{t(feed ? 'flow.stale' : 'flow.unavailable')}</p>}
      {!feed && !failure && <p>{t('flow.loading')}</p>}
      {feed && (
        <>
          {!weekly && kpi?.window ? (
            <div className={styles.kpis}>
              <div className={styles.big}>
                <strong>{byTokens ? compact(kpi.tokens) : money(kpi.usd)}</strong>
                <small>{kpi.label}</small>
              </div>
              <div className={styles.cells}>
                <div>
                  <small>{byTokens ? t('flow.price') : t('flow.tokens', 'Tokens')}</small>
                  <b>{byTokens ? money(kpi.usd) : compact(kpi.tokens)}</b>
                </div>
                <div>
                  <small>{t('flow.sessions', 'Sessions')}</small>
                  <b>{kpi.sessions}</b>
                </div>
                <div>
                  <small>{t('flow.cache', 'Cache hit')}</small>
                  <b>{kpi.cache.toFixed(1)}%</b>
                </div>
              </div>
            </div>
          ) : !weekly && kpi ? (
            <div className={styles.kpis}>
              <div className={styles.big}>
                <strong>{byTokens ? compact(kpi.tokens) : money(kpi.usd)}</strong>
                {(byTokens ? kpi.vs_avg_tokens : kpi.vs_avg) != null && (
                  <span
                    className={
                      ((byTokens ? kpi.vs_avg_tokens : kpi.vs_avg) ?? 0) < 0
                        ? styles.good
                        : styles.bad
                    }
                  >
                    {signed((byTokens ? kpi.vs_avg_tokens : kpi.vs_avg) ?? 0)}
                  </span>
                )}
                <small>
                  {t('flow.vsAvg', 'vs 27d')}{' '}
                  {byTokens ? compact(kpi.avg_tokens ?? 0) : money(kpi.avg)}
                </small>
              </div>
              <div className={styles.cells}>
                <div>
                  <small>{t('flow.prior', 'Prior day')}</small>
                  <b>{byTokens ? compact(kpi.prev_tokens ?? 0) : money(kpi.prev)}</b>
                </div>
                <div>
                  <small>{byTokens ? t('flow.price') : t('flow.tokens', 'Tokens')}</small>
                  <b>{byTokens ? money(kpi.usd) : compact(kpi.tokens)}</b>
                </div>
                <div>
                  <small>{t('flow.sessions', 'Sessions')}</small>
                  <b>{kpi.sessions}</b>
                </div>
                <div>
                  <small>{t('flow.cache', 'Cache hit')}</small>
                  <b>{kpi.cache.toFixed(1)}%</b>
                </div>
              </div>
            </div>
          ) : (
            <div className={styles.kpis}>
              <div className={styles.big}>
                <strong>{points(dayTotal)}</strong>
                <small>
                  {meter?.name} {feed.window ? span(feed.window) : t('flow.today')}
                  {feed.span ? (
                    <>
                      {' '}
                      {clock(feed.span.from)}–{clock(feed.span.to)} CT
                      {Date.parse(feed.generated) - Date.parse(feed.span.to) > 1800000 &&
                        ' ' + t('flow.stale')}
                    </>
                  ) : null}
                  {!feed.span && meter?.at && (
                    <>
                      {' '}
                      {meter.method} {clock(meter.at)} CT
                      {Date.parse(feed.generated) - Date.parse(meter.at) > 1800000 &&
                        ' ' + t('flow.stale')}
                    </>
                  )}
                </small>
              </div>
            </div>
          )}
          {focus && (
            <div className={styles.controls}>
              <button
                className={styles.chip}
                onClick={() => {
                  setFocus(undefined);
                  setPick(undefined);
                }}
              >
                {t('flow.all')} ×
              </button>
              <span className={styles.crumb}>
                {crumb(focus)} <b>{label(shownTotal)}</b>
              </span>
            </div>
          )}
          {shown.length ? (
            <div className={styles.card}>
              <Sankey
                paths={shown}
                colors={feed.colors}
                height={height}
                pick={pick}
                label={label}
                onPick={setPick}
                mark={mark}
              />
            </div>
          ) : (
            <p>{t(weekly && meter?.value == null ? 'flow.unavailable' : 'flow.empty')}</p>
          )}
          {shown.length > 0 && (
            <div className={styles.card}>
              {pick ? (
                <>
                  <div className={styles.detailHead}>
                    <span className={styles.crumb}>{crumb(pick)}</span>
                    <b>{label(pickedTotal)}</b>
                    <span className={styles.share}>
                      {Math.round((pickedTotal / (shownTotal || 1)) * 100)}%
                    </span>
                    <span className={styles.actions}>
                      <button
                        onClick={() => {
                          setFocus(pick);
                          setPick(undefined);
                        }}
                      >
                        {t('flow.isolate', 'Isolate')}
                      </button>
                      <button onClick={() => setPick(undefined)}>×</button>
                    </span>
                  </div>
                  <div className={styles.split}>
                    {dims.map((dim) => (
                      <Rows
                        key={dim}
                        title={dimName[dim]}
                        rows={group(dim, picked)}
                        total={pickedTotal}
                        label={label}
                        onPick={(name) => narrow(dim, name)}
                      />
                    ))}
                  </div>
                </>
              ) : (
                <div className={styles.split}>
                  <Rows
                    title={t('flow.top', 'Top paths')}
                    rows={[...shown]
                      .sort((a, b) => b[3] - a[3])
                      .map((p) => [p[0] + ' › ' + p[1] + ' › ' + p[2], p[3]])}
                    total={shownTotal}
                    label={label}
                    onPick={(name) => {
                      const [p, m, j] = name.split(' › ');
                      setPick([p, m, j]);
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
