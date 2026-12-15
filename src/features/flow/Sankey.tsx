import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { Colors, Path } from './data';
import { fit, ink, layout, ribbon, type Node, type Pick } from './sankey';
import styles from './Sankey.module.scss';

type Props = {
  paths: Path[];
  colors: Colors;
  height: number;
  pick?: Pick;
  label: (v: number) => string;
  onPick: (pick?: Pick) => void;
  mark?: boolean;
};

const nodePick = (n: Node): Pick =>
  [n.col === 0 ? n.name : null, n.col === 1 ? n.name : null, n.col === 2 ? n.name : null];
const same = (a?: Pick, b?: Pick) => !!a && !!b && a.every((v, i) => v === b[i]);
const geo = (s: Record<string, string | number>) => s as CSSProperties;

function useDark() {
  const bg = getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.map(Number) ?? [];
  return bg.length >= 3 && bg[0] * 0.3 + bg[1] * 0.59 + bg[2] * 0.11 < 110;
}

export function Sankey({ paths, colors, height, pick, label, onPick, mark = false }: Props) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<Pick>();
  const dark = useDark();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(Math.round(el.clientWidth));
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const active = pick ?? hover;
  const lit = !!active || mark;
  const projects = new Set(paths.map((p) => p[2])).size;
  const H = Math.max(height, projects * 17 + 50);
  const g = useMemo(
    () => (width ? layout(paths, width, H, active, colors, dark, label, mark) : undefined),
    [paths, width, H, active, colors, dark, label, mark]
  );
  const toggle = (next: Pick) => onPick(same(pick, next) ? undefined : next);
  const enter = (e: React.PointerEvent, next: Pick) => {
    if (e.pointerType === 'mouse') setHover(next);
  };
  const leave = () => setHover(undefined);
  const dim = (n: { sub: number }) => (lit && !n.sub ? 0.28 : 1);

  return (
    <div ref={box} className={styles.box}>
      {g && (
        <svg
          width={width}
          height={H}
          viewBox={`0 0 ${width} ${H}`}
          className={styles.chart}
          onClick={(e) => {
            if (e.target === e.currentTarget) onPick(undefined);
          }}
        >
          <text className={styles.head} x={0} y={11}>
            {t('flow.provider').toUpperCase()}
          </text>
          <text className={styles.head} x={width / 2} y={11} textAnchor="middle">
            {t('flow.model').toUpperCase()}
          </text>
          <text className={styles.head} x={width} y={11} textAnchor="end">
            {t('flow.project').toUpperCase()}
          </text>
          <g>
            {g.links.map((l) => {
              const next: Pick =
                l.seg === 0 ? [l.a, l.b, null] : [null, l.a, l.b];
              return (
                <path
                  key={l.key}
                  className={styles.ribbon}
                  fill={l.color}
                  style={geo({
                    d: `path("${ribbon(l.xa, l.ya, l.xb, l.yb, Math.max(l.h, 0.6))}")`,
                    opacity: lit ? 0.16 : dark ? 0.62 : 0.55,
                  })}
                  onClick={() => toggle(next)}
                  onPointerEnter={(e) => enter(e, next)}
                  onPointerLeave={leave}
                >
                  <title>
                    {l.a + ' → ' + l.b + ' ' + label(l.value)}
                  </title>
                </path>
              );
            })}
          </g>
          <g className={styles.over}>
            {g.links.map((l) => (
              <path
                key={l.key}
                fill={l.color}
                style={geo({
                  d: `path("${ribbon(l.xa, l.ya, l.xb, l.yb, lit ? l.sub * g.k : 0)}")`,
                  opacity: lit && l.sub ? 0.92 : 0,
                })}
              />
            ))}
          </g>
          {g.nodes.map((n) => {
            const next = nodePick(n);
            const cy = n.y + n.h / 2;
            const side = n.col !== 1;
            const leftSide = n.col === 0;
            const ex = leftSide ? n.x - 1 : n.x + n.w + 1;
            const lx = leftSide ? n.x - 6 : n.x + n.w + 6;
            const room = leftSide ? g.gutter[0] : g.gutter[1];
            const val = label(n.value);
            const show = lit && n.sub && n.sub < n.value * 0.995 ? label(n.sub) + ' / ' : '';
            return (
              <g
                key={n.col + n.name}
                className={styles.node}
                style={{ opacity: dim(n) }}
                role="button"
                tabIndex={0}
                aria-label={n.name + ' ' + val}
                aria-pressed={same(pick, next)}
                onClick={() => toggle(next)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggle(next);
                  }
                }}
                onPointerEnter={(e) => enter(e, next)}
                onPointerLeave={leave}
              >
                <rect
                  className={styles.hit}
                  style={geo({
                    x: side ? (leftSide ? 0 : n.x - 6) + 'px' : n.x + 'px',
                    y: Math.min(n.y, n.ly - 12) + 'px',
                    width: side ? (leftSide ? n.x + n.w + 6 : width - n.x + 6) + 'px' : n.w + 'px',
                    height: Math.max(n.h, 26, Math.abs(n.ly - cy) + 26) + 'px',
                  })}
                />
                <rect
                  className={styles.bar}
                  fill={n.color}
                  rx={n.col === 1 ? 2 : 1}
                  style={geo({ x: n.x + 'px', y: n.y + 'px', width: n.w + 'px', height: n.h + 'px' })}
                />
                {side && (
                  <>
                    <path
                      className={styles.leader}
                      style={geo({
                        d: `path("M${ex},${cy}L${lx + (leftSide ? 2 : -2)},${n.ly}")`,
                        opacity: Math.abs(n.ly - cy) > 3 ? 0.7 : 0,
                      })}
                    />
                    <text
                      className={styles.label}
                      textAnchor={leftSide ? 'end' : 'start'}
                      style={{ transform: `translate(${lx}px, ${n.ly}px)` }}
                    >
                      {leftSide || g.stacked ? (
                        <>
                          <tspan x={0} y={-2}>
                            {fit(n.name, room)}
                          </tspan>
                          <tspan x={0} y={12} className={styles.value}>
                            {show}
                            {val}
                          </tspan>
                        </>
                      ) : (
                        <tspan y={4}>
                          {fit(n.name, room - val.length * 7.2 - 4)}{' '}
                          <tspan className={styles.value}>
                            {show}
                            {val}
                          </tspan>
                        </tspan>
                      )}
                    </text>
                  </>
                )}
                {!side && n.h >= 14 && (
                  <text
                    className={styles.inside}
                    textAnchor="middle"
                    fill={ink(n.color)}
                    style={{ transform: `translate(${n.x + n.w / 2}px, ${cy}px)` }}
                  >
                    {n.h >= 30 ? (
                      <>
                        <tspan x={0} y={-2}>
                          {fit(n.name, n.w - 6)}
                        </tspan>
                        <tspan x={0} y={12} className={styles.value}>
                          {show ? label(n.sub) : val}
                        </tspan>
                      </>
                    ) : (
                      <tspan x={0} y={4}>
                        {(n.name + ' ' + val).length * 6.6 < n.w - 6 ? (
                          <>
                            {n.name} <tspan className={styles.value}>{val}</tspan>
                          </>
                        ) : (
                          fit(n.name, n.w - 6)
                        )}
                      </tspan>
                    )}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
