import { describe, expect, test } from 'bun:test';
import {
  DAY_MS,
  HOUR_MS,
  buildTimelineLane,
  buildTimelineLanes,
  currentWindowSpan,
  addCalendarDays,
  extendSpanToCoverNextWindows,
  laneHasWindow,
  pickLaneWindow,
  projectLane,
  projectResetCredits,
  startOfDay,
  startOfWeek,
  timelineSpan,
  timelineSpanZoomed,
  clampTimelineZoomDays,
  TIMELINE_ZOOM_BOUNDS,
  scheduledRemainingAt,
  sortTimelineLanes,
  timelineLaneKey,
  TIMELINE_LANE_ORDER,
  windowsIn,
  zoomCurrentSpan,
  zoomSpanAtAnchor,
  visibleUsedPercent,
} from '../src/features/quota/quotaTimelineModel';
import type { TimelineLane } from '../src/features/quota/quotaTimelineModel';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m, d, h, min).getTime();

describe('complete current windows', () => {
  const now = Date.parse('2026-09-12T08:00:00-05:00');
  const lane = (
    provider: TimelineLane['provider'],
    reset: string,
    periodHours = 168
  ): TimelineLane => ({
    name: provider,
    displayName: provider,
    provider,
    anchorMs: Date.parse(reset),
    periodHours,
    remaining: 80,
    limits: [],
    resetCredits: [],
  });

  test('fits every weekly start and reset while keeping Cursor monthly scale bounded', () => {
    const lanes = [
      lane('claude', '2026-09-16T02:00:00-05:00'),
      lane('codex', '2026-09-19T05:30:33-05:00'),
      lane('xai', '2026-09-16T16:28:00-05:00'),
      lane('muse', '2026-09-13T19:00:00-05:00'),
      lane('antigravity', '2026-09-14T12:00:00-05:00'),
      lane('kimi', '2026-09-18T12:00:00-05:00'),
      lane('cursor', '2026-09-19T05:47:00-05:00', 720),
    ];
    const span = currentWindowSpan(lanes, now, 15);
    expect(span.startMs).toBe(Date.parse('2026-09-06T00:00:00-05:00'));
    for (const item of lanes.filter((item) => item.provider !== 'cursor')) {
      const live = projectLane(item, span.startMs, span.endMs, now, 'weekly').find(
        (w) => w.state === 'live'
      )!;
      expect(live.startMs).toBeGreaterThanOrEqual(span.startMs);
      expect(live.endMs).toBeLessThanOrEqual(span.endMs);
      expect(live.widthPercent).toBeCloseTo((100 * 168 * HOUR_MS) / (span.endMs - span.startMs));
    }
  });

  test('keeps a session that opened yesterday fully visible', () => {
    const midnight = Date.parse('2026-09-12T00:10:00-05:00');
    const session = lane('claude', '2026-09-12T02:00:00-05:00', 5);
    const span = currentWindowSpan([session], midnight, 3);
    expect(span.startMs).toBe(Date.parse('2026-09-11T00:00:00-05:00'));
    expect(
      projectLane(session, span.startMs, span.endMs, midnight, 'session').find(
        (w) => w.state === 'live'
      )?.widthPercent
    ).toBeCloseTo((100 * 5) / 72);
  });

  test('advances at the exact reset without carrying stale usage forward', () => {
    const item = lane('codex', '2026-09-19T05:30:33-05:00');
    const span = currentWindowSpan([item], item.anchorMs!, 15);
    const live = projectLane(item, span.startMs, span.endMs, item.anchorMs!, 'weekly').find(
      (w) => w.state === 'live'
    )!;
    expect(live.startMs).toBe(item.anchorMs!);
    expect(live.endMs).toBe(item.anchorMs! + 168 * HOUR_MS);
    expect(live.remaining).toBeNull();
  });

  test('calendar grid has distinct midnights across both DST changes', () => {
    for (const [start, hours] of [
      ['2026-03-08T00:00:00-06:00', 23],
      ['2026-11-01T00:00:00-05:00', 25],
    ] as const) {
      expect(addCalendarDays(Date.parse(start), 1) - Date.parse(start)).toBe(hours * HOUR_MS);
    }
  });
});

describe('windowsIn', () => {
  test('projects backwards and forwards from the anchor', () => {
    // Anchor is a known reset; the span opens before the current window did.
    const anchor = at(2026, 6, 29, 12);
    const from = anchor - 2.5 * DAY_MS;
    const to = anchor + 1.5 * DAY_MS;

    const windows = windowsIn(anchor, DAY_MS, from, to);

    // A 4-day span of daily windows needs 5 bars: the span edges fall mid-window,
    // so there's a partial window at each end.
    expect(windows.length).toBe(5);
    // Every boundary sits on a whole period from the anchor.
    for (const window of windows) {
      // `+ 0` normalizes JS's -0 from a negative remainder (windows before the anchor).
      expect(((window.endMs - anchor) % DAY_MS) + 0).toBe(0);
      expect(window.endMs - window.startMs).toBe(DAY_MS);
    }
    expect(windows.some((w) => w.startMs <= anchor && w.endMs >= anchor)).toBe(true);
    // Fully covers the requested range.
    expect(windows[0].startMs).toBeLessThanOrEqual(from);
    expect(windows[windows.length - 1].endMs).toBeGreaterThanOrEqual(to);
  });

  test('covers the whole span with no gaps or overlaps', () => {
    const windows = windowsIn(at(2026, 6, 29), 5 * HOUR_MS, at(2026, 6, 28), at(2026, 6, 30));
    for (let i = 1; i < windows.length; i += 1) {
      expect(windows[i].startMs).toBe(windows[i - 1].endMs);
    }
  });

  test('rejects a degenerate period, span or anchor', () => {
    expect(windowsIn(1000, 0, 0, 5000)).toEqual([]);
    expect(windowsIn(1000, -5, 0, 5000)).toEqual([]);
    expect(windowsIn(NaN, 1000, 0, 5000)).toEqual([]);
    expect(windowsIn(1000, 1000, 5000, 5000)).toEqual([]);
  });

  test('bails out rather than looping forever on an absurd period', () => {
    // A bad payload could give a 1ms period over a fortnight.
    expect(windowsIn(0, 1, 0, 14 * DAY_MS)).toEqual([]);
  });
});

describe('span boundaries', () => {
  test('startOfDay and startOfWeek land on local midnight', () => {
    const mid = at(2026, 6, 29, 14, 37);
    expect(new Date(startOfDay(mid)).toISOString()).toBe('2026-07-29T05:00:00.000Z');
    expect(new Date(startOfWeek(mid)).toISOString()).toBe('2026-07-26T05:00:00.000Z');
  });

  test('weekly span starts today and looks fifteen days ahead', () => {
    const now = at(2026, 6, 29, 14, 0); // a Wednesday
    const span = timelineSpan('weekly', 0, now);

    expect(new Date(span.startMs).toISOString()).toBe('2026-07-29T05:00:00.000Z');
    expect(span.days).toBe(15);
    expect(span.startMs).toBeLessThanOrEqual(now);
    expect(span.endMs).toBeGreaterThan(now);
  });

  test('scheduledRemainingAt returns the linear on-pace remaining percent', () => {
    const start = at(2026, 6, 1, 0);
    const end = at(2026, 6, 8, 0);
    const mid = at(2026, 6, 4, 12);
    expect(scheduledRemainingAt(mid, start, end)).toBe(50);
    expect(scheduledRemainingAt(start, start, end)).toBe(100);
    expect(scheduledRemainingAt(end - 1, start, end)).toBe(0);
    expect(scheduledRemainingAt(start - 1, start, end)).toBeNull();
  });

  test('timelineSpanZoomed clamps the visible day count from the slider', () => {
    const now = at(2026, 6, 29, 14, 0);
    const zoomedIn = timelineSpanZoomed('weekly', 0, now, 5);
    expect(zoomedIn.days).toBe(5);
    expect(zoomedIn.endMs - zoomedIn.startMs).toBe(5 * DAY_MS);

    const zoomedOut = timelineSpanZoomed('weekly', 0, now, 99);
    expect(zoomedOut.days).toBe(TIMELINE_ZOOM_BOUNDS.weekly.max);

    expect(clampTimelineZoomDays('session', 0)).toBe(TIMELINE_ZOOM_BOUNDS.session.min);
  });

  test('offsets step a week in weekly mode and a day in session mode', () => {
    const now = at(2026, 6, 29, 14, 0);
    const weekly = timelineSpan('weekly', 0, now);
    const weeklyNext = timelineSpan('weekly', 1, now);
    expect(Math.round((weeklyNext.startMs - weekly.startMs) / DAY_MS)).toBe(7);

    const session = timelineSpan('session', 0, now);
    const sessionNext = timelineSpan('session', 1, now);
    expect(Math.round((sessionNext.startMs - session.startMs) / DAY_MS)).toBe(1);
    expect(session.days).toBe(3);
  });

  test('spans a whole number of days even across a DST transition', () => {
    // US DST springs forward 2026-03-08; fixed millisecond math would land at 23:00.
    const span = timelineSpan('weekly', 0, at(2026, 2, 10, 12));
    const hour = (ms: number) =>
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago',
        hour: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(ms));
    expect(hour(span.startMs)).toBe('00');
    expect(hour(span.endMs)).toBe('00');
  });
});

describe('extendSpanToCoverNextWindows', () => {
  const lane = (over: Partial<TimelineLane> = {}): TimelineLane => ({
    name: 'a.json',
    displayName: 'Alice',
    provider: 'claude',
    anchorMs: at(2026, 8, 16, 20),
    periodHours: 24 * 7,
    remaining: 50,
    limits: [],
    resetCredits: [],
    ...over,
  });

  test('extends the weekly span to cover the full next window of the latest reset', () => {
    // Sep 10, 2026 (Thu). Base forward view is Sep 10 – Sep 25.
    const now = at(2026, 8, 10, 12);
    const base = timelineSpan('weekly', 0, now);
    expect(base.days).toBe(15);

    // A late reset opens Sep 24 and ends Oct 1, beyond the default view.
    const grok = lane({
      name: 'grok.json',
      displayName: 'Grok',
      provider: 'xai',
      anchorMs: at(2026, 8, 24, 16, 28),
      periodHours: 30 * 24,
    });

    const extended = extendSpanToCoverNextWindows(base, [grok], now);
    expect(extended.endMs).toBeGreaterThanOrEqual(at(2026, 9, 24, 16, 28));
    expect(extended.days).toBeGreaterThan(base.days);
    // Rounded up to a whole number of days from the same start.
    expect((extended.endMs - extended.startMs) % DAY_MS).toBe(0);
    expect(extended.startMs).toBe(base.startMs);
  });

  test('returns the base span unchanged when no next window needs extension', () => {
    const now = at(2026, 8, 10, 12);
    const base = timelineSpan('weekly', 0, now);
    // Next window ends Sep 19, inside the Sep 10 – Sep 25 base span.
    const lane = {
      name: 'a.json',
      displayName: 'Alice',
      provider: 'claude',
      anchorMs: at(2026, 8, 12, 20),
      periodHours: 24 * 7,
      remaining: 50,
      limits: [],
      resetCredits: [],
    };
    expect(extendSpanToCoverNextWindows(base, [lane], now)).toBe(base);
  });

  test('ignores lanes with no anchor or period', () => {
    const now = at(2026, 8, 10, 12);
    const base = timelineSpan('weekly', 0, now);
    const empty = lane({ anchorMs: null, periodHours: null });
    expect(extendSpanToCoverNextWindows(base, [empty], now)).toBe(base);
  });

  test('the extension cap keeps a 30-day subscription from ballooning the view', () => {
    const now = at(2026, 8, 10, 12);
    const base = timelineSpan('weekly', 0, now);
    // Next window ends 30 days after the Sep 12 reset — far beyond any
    // reasonable fortnight extension.
    const cursor = lane({
      name: 'cursor.json',
      displayName: 'Cursor',
      provider: 'cursor',
      anchorMs: at(2026, 8, 12, 20),
      periodHours: 30 * 24,
    });
    const capped = extendSpanToCoverNextWindows(base, [cursor], now, 14);
    expect(capped).toBe(base);
    // Uncapped (or a generous cap) still covers it for callers that want it.
    const uncapped = extendSpanToCoverNextWindows(base, [cursor], now);
    expect(uncapped.endMs).toBeGreaterThan(base.endMs);
  });
});

describe('projectLane', () => {
  const lane = (over: Partial<TimelineLane> = {}): TimelineLane => ({
    name: 'a.json',
    displayName: 'Alice',
    provider: 'claude',
    anchorMs: at(2026, 6, 29, 20),
    periodHours: 24 * 7,
    remaining: 40,
    limits: [],
    resetCredits: [],
    ...over,
  });

  const span = timelineSpan('weekly', 0, at(2026, 6, 29, 12));

  test('classifies past, live and next windows against now', () => {
    const now = at(2026, 6, 29, 12);
    const windows = projectLane(lane(), span.startMs, span.endMs, now, 'weekly');

    expect(windows.length).toBeGreaterThan(0);
    const live = windows.filter((w) => w.state === 'live');
    expect(live.length).toBe(1);
    expect(live[0].startMs).toBeLessThanOrEqual(now);
    expect(live[0].endMs).toBeGreaterThan(now);
    expect(live[0].remaining).toBe(40);
    expect(windows.filter((w) => w.state === 'past').every((w) => w.endMs <= now)).toBe(true);
    expect(windows.filter((w) => w.state === 'next').every((w) => w.startMs > now)).toBe(true);
  });

  test('does not carry stale remaining usage past the reported reset', () => {
    const nowAfterReset = at(2026, 6, 30, 12);
    const windows = projectLane(lane(), span.startMs, span.endMs, nowAfterReset, 'weekly');
    const live = windows.find((window) => window.state === 'live');

    expect(live).toBeDefined();
    expect(live?.startMs).toBe(at(2026, 6, 29, 20));
    expect(live?.remaining).toBeNull();
  });

  test('clips bars to the visible span', () => {
    const windows = projectLane(lane(), span.startMs, span.endMs, at(2026, 6, 29, 12), 'weekly');
    for (const window of windows) {
      expect(window.leftPercent).toBeGreaterThanOrEqual(0);
      expect(window.widthPercent).toBeGreaterThan(0);
      expect(window.leftPercent + window.widthPercent).toBeLessThanOrEqual(100.0001);
    }
  });

  test('returns nothing when the lane has no anchor or period', () => {
    const now = at(2026, 6, 29, 12);
    expect(projectLane(lane({ anchorMs: null }), span.startMs, span.endMs, now, 'weekly')).toEqual(
      []
    );
    expect(
      projectLane(lane({ periodHours: null }), span.startMs, span.endMs, now, 'weekly')
    ).toEqual([]);
  });

  test('session mode projects only real 5-hour windows', () => {
    const now = at(2026, 6, 29, 12);
    const sessionSpan = timelineSpan('session', 0, now);

    expect(projectLane(lane(), sessionSpan.startMs, sessionSpan.endMs, now, 'session')).toEqual([]);

    const windows = projectLane(
      lane({ periodHours: 5 }),
      sessionSpan.startMs,
      sessionSpan.endMs,
      now,
      'session'
    );
    expect(windows.some((w) => w.endMs - w.startMs === 5 * HOUR_MS)).toBe(true);
  });

  test('projects only unexpired reset credits inside the visible span', () => {
    const now = at(2026, 6, 29, 12);
    const visibleExpiry = at(2026, 7, 2, 12);
    const marks = projectResetCredits(
      lane({
        resetCredits: [
          { id: 'expired', grantedAtMs: null, expiresAtMs: now - HOUR_MS },
          { id: 'visible', grantedAtMs: now - DAY_MS, expiresAtMs: visibleExpiry },
          { id: 'outside', grantedAtMs: now, expiresAtMs: span.endMs + HOUR_MS },
        ],
      }),
      span.startMs,
      span.endMs,
      now
    );

    expect(marks).toHaveLength(1);
    expect(marks[0].id).toBe('visible');
    expect(marks[0].leftPercent).toBe(
      ((visibleExpiry - span.startMs) / (span.endMs - span.startMs)) * 100
    );
  });
});

describe('pickLaneWindow', () => {
  test('ignores windows with no reset instant', () => {
    const chosen = pickLaneWindow([
      { resetAtMs: null, periodHours: 168 },
      { resetAtMs: 1000, periodHours: 5 },
      { resetAtMs: undefined, periodHours: 168 },
    ]);
    expect(chosen?.resetAtMs).toBe(1000);
  });

  /**
   * The bug this rule exists for: across a fortnight, the 5-hour window always
   * resets soonest, so "pick the soonest" drew ~67 slivers per lane instead of
   * two readable weekly bars.
   */
  test('prefers the longest window that fits the span, not the soonest reset', () => {
    const fiveHour = { resetAtMs: 1_000, periodHours: 5 };
    const weekly = { resetAtMs: 9_000, periodHours: 168 };

    expect(pickLaneWindow([fiveHour, weekly], 14 * 24)).toBe(weekly);
    // A three-day span can't fit a weekly window, so the short one wins.
    expect(pickLaneWindow([fiveHour, weekly], 3 * 24)).toBe(fiveHour);
  });

  test('breaks a period tie on the soonest reset', () => {
    const later = { resetAtMs: 9_000, periodHours: 168 };
    const sooner = { resetAtMs: 5_000, periodHours: 168 };
    expect(pickLaneWindow([later, sooner], 14 * 24)).toBe(sooner);
  });

  test('falls back to the shortest available rather than drawing nothing', () => {
    // Every window is longer than the span — still better to draw one.
    const monthly = { resetAtMs: 5_000, periodHours: 720 };
    expect(pickLaneWindow([monthly], 3 * 24)).toBe(monthly);
  });

  test('returns null when nothing qualifies', () => {
    expect(pickLaneWindow([{ resetAtMs: null }])).toBeNull();
    expect(pickLaneWindow([])).toBeNull();
  });
});

describe('buildTimelineLane', () => {
  const base = { name: 'a.json', displayName: 'Alice' };

  test('claude/codex: anchors on the span-appropriate window, remaining from used', () => {
    const soon = at(2026, 6, 29, 20);
    const later = at(2026, 7, 1, 20);
    const quota = {
      status: 'success',
      windows: [
        { label: '7-day', usedPercent: 93, resetAtMs: later, periodHours: 168 },
        {
          id: 'seven-day-fable',
          label: 'fable',
          usedPercent: 64,
          resetAtMs: later,
          periodHours: 168,
        },
        { label: '5-hour', usedPercent: 20, resetAtMs: soon, periodHours: 5 },
      ],
    };

    // Fortnight view: the weekly window, even though the 5-hour resets sooner.
    const weekly = buildTimelineLane({
      ...base,
      provider: 'claude',
      quota,
      maxPeriodHours: 14 * 24,
    });
    expect(weekly.anchorMs).toBe(later);
    expect(weekly.periodHours).toBe(168);
    expect(weekly.remaining).toBe(7); // stored USED

    // Three-day view: the weekly window doesn't fit, so the short one is used.
    const session = buildTimelineLane({
      ...base,
      provider: 'claude',
      quota,
      maxPeriodHours: 3 * 24,
    });
    expect(session.anchorMs).toBe(soon);
    expect(session.periodHours).toBe(5);
    expect(session.remaining).toBe(80);

    expect(weekly.limits).toEqual([]);
    expect(weekly.compactHead).toBe(true);
  });

  test('keeps the canonical fable row in the Claude reset timeline', () => {
    const reset = at(2026, 7, 1, 20);
    const lane = buildTimelineLane({
      ...base,
      provider: 'claude',
      quota: {
        status: 'success',
        windows: [
          {
            id: 'seven-day-fable',
            label: 'fable',
            usedPercent: 40,
            resetAtMs: reset,
            periodHours: 168,
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });
    expect(lane.limits).toEqual([]);
    expect(lane.compactHead).toBe(true);
    expect(lane.anchorMs).toBe(reset);
  });

  test('splits Fable into its own Claude lane instead of stacking', () => {
    const reset = at(2026, 7, 1, 20);
    const lanes = buildTimelineLanes({
      ...base,
      provider: 'claude',
      displayName: 'Claude account',
      quota: {
        status: 'success',
        windows: [
          {
            id: 'seven-day',
            label: 'All models',
            usedPercent: 20,
            resetAtMs: reset,
            periodHours: 168,
          },
          {
            id: 'seven-day-fable',
            label: 'Fable',
            usedPercent: 40,
            resetAtMs: reset,
            periodHours: 168,
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });

    expect(lanes).toHaveLength(2);
    expect(lanes.map((lane) => lane.displayName)).toEqual([
      'Claude account',
      'Claude account · Fable',
    ]);
    expect(lanes.map((lane) => lane.remaining)).toEqual([80, 60]);
    expect(lanes.map((lane) => timelineLaneKey(lane))).toEqual(['claude', 'fable']);
    expect(lanes.every((lane) => lane.stackedBars === undefined)).toBe(true);
  });

  test('sortTimelineLanes puts Claude, Codex, Fable, Antigravity, Muse, Grok first and Cursor last', () => {
    const lane = (name: string, provider: TimelineLane['provider']) =>
      ({ name, provider }) as TimelineLane;
    const sorted = sortTimelineLanes([
      lane('Cursor Ultra', 'cursor'),
      lane('grok', 'xai'),
      lane('muse', 'muse'),
      lane('claude:fable', 'claude'),
      lane('kimi', 'kimi'),
      lane('codex-b', 'codex'),
      lane('codex-a', 'codex'),
      lane('agy', 'antigravity'),
      lane('claude', 'claude'),
    ]);
    expect(sorted.map((item) => item.name)).toEqual([
      'claude',
      'codex-b',
      'codex-a',
      'claude:fable',
      'agy',
      'muse',
      'grok',
      'kimi',
      'Cursor Ultra',
    ]);
    expect(TIMELINE_LANE_ORDER[TIMELINE_LANE_ORDER.length - 1]).toBe('cursor');
  });

  test('stacks Cursor Models and Other Models in one lane without duplicate chips', () => {
    const reset = at(2026, 9, 19, 12);
    const lanes = buildTimelineLanes({
      ...base,
      provider: 'cursor',
      displayName: 'Cursor Ultra',
      quota: {
        status: 'success',
        rows: [
          {
            id: 'session',
            label: 'Cursor Models',
            used: 12.39,
            limit: 100,
            resetAtMs: reset,
            periodHours: 720,
          },
          {
            id: 'weekly',
            label: 'Other Models',
            used: 60.79,
            limit: 100,
            resetAtMs: reset,
            periodHours: 720,
          },
          {
            id: 'monthly',
            label: 'Included total',
            used: 19.31,
            limit: 100,
            resetAtMs: reset,
            periodHours: 720,
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });

    expect(lanes).toHaveLength(1);
    expect(lanes[0]?.displayName).toBe('Cursor Ultra');
    expect(lanes[0]?.remaining).toBe(39);
    expect(lanes[0]?.limits).toEqual([]);
    expect(lanes[0]?.stackedBars).toEqual([
      { id: 'session', label: 'Cursor Models', remaining: 88 },
      { id: 'weekly', label: 'Other Models', remaining: 39 },
    ]);
  });

  test('cursor: prefers the Cursor Models pool when lanes are not split', () => {
    const reset = at(2026, 9, 19, 12);
    const lane = buildTimelineLane({
      ...base,
      provider: 'cursor',
      quota: {
        status: 'success',
        rows: [
          {
            id: 'session',
            label: 'Cursor Models',
            used: 12,
            limit: 100,
            resetAtMs: reset,
            periodHours: 720,
          },
          {
            id: 'weekly',
            label: 'Other Models',
            used: 61,
            limit: 100,
            resetAtMs: reset,
            periodHours: 720,
          },
        ],
      },
      maxPeriodHours: 3 * 24,
    });

    expect(lane.remaining).toBe(88);
    expect(lane.limits).toEqual([]);
  });

  test('codex timeline drops Spark model windows', () => {
    const reset = at(2026, 7, 1, 20);
    const lane = buildTimelineLane({
      ...base,
      provider: 'codex',
      quota: {
        status: 'success',
        windows: [
          {
            id: 'weekly',
            label: 'Weekly limit',
            usedPercent: 70,
            resetAtMs: reset,
            periodHours: 168,
          },
          {
            id: 'gpt-5-3-codex-spark-weekly-0',
            label: 'GPT-5.3-Codex-Spark weekly limit',
            usedPercent: 2,
            resetAtMs: reset,
            periodHours: 168,
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });

    expect(lane.limits).toEqual([{ label: 'Weekly limit', remaining: 30 }]);
  });

  test('antigravity weekly view keeps only the weekly Gemini bucket', () => {
    const reset = at(2026, 7, 1, 20);
    const lane = buildTimelineLane({
      ...base,
      provider: 'antigravity',
      quota: {
        status: 'success',
        groups: [
          {
            buckets: [
              {
                label: '5 hour limit',
                remainingFraction: 0.4,
                resetAtMs: 1000,
                periodHours: 5,
              },
              {
                label: 'Weekly limit',
                remainingFraction: 0.82,
                resetAtMs: reset,
                periodHours: 168,
              },
            ],
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });

    expect(lane.anchorMs).toBe(reset);
    expect(lane.periodHours).toBe(168);
    expect(lane.limits).toEqual([]);
    expect(lane.compactHead).toBe(true);
  });

  test('muse weekly view ignores scraped reset times and uses Sunday 7 PM Central', () => {
    const now = at(2026, 8, 10, 15, 47);
    const wrongReset = at(2026, 7, 1, 20);
    const lane = buildTimelineLane({
      ...base,
      provider: 'muse',
      nowMs: now,
      quota: {
        status: 'success',
        rows: [
          {
            id: 'weekly',
            label: 'Weekly limit',
            used: 12,
            limit: 100,
            resetAtMs: wrongReset,
            periodHours: 56,
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });

    expect(lane.anchorMs).not.toBe(wrongReset);
    expect(lane.periodHours).toBe(168);
    expect(lane.anchorMs).toBeGreaterThan(now);
  });

  test('muse weekly view keeps only High Usage with a compact head', () => {
    const now = at(2026, 7, 1, 12);
    const lane = buildTimelineLane({
      ...base,
      provider: 'muse',
      nowMs: now,
      quota: {
        status: 'success',
        rows: [
          {
            id: 'session',
            label: 'Current usage',
            used: 20,
            limit: 100,
            resetAtMs: 1000,
            periodHours: 5,
          },
          {
            id: 'weekly',
            label: 'Weekly limit',
            used: 41,
            limit: 100,
            resetAtMs: at(2026, 7, 1, 20),
            periodHours: 168,
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });

    expect(lane.anchorMs).toBeGreaterThan(now);
    expect(lane.periodHours).toBe(168);
    expect(lane.limits).toEqual([]);
    expect(lane.compactHead).toBe(true);
  });

  test('muse timeline lane stacks High Usage on the Sunday 7 PM cadence', () => {
    const now = at(2026, 8, 10, 15);
    const lanes = buildTimelineLanes({
      ...base,
      provider: 'muse',
      displayName: 'Muse High Usage',
      nowMs: now,
      quota: {
        status: 'success',
        rows: [
          {
            id: 'weekly',
            label: 'Weekly limit',
            used: 66,
            limit: 100,
            resetAtMs: null,
            periodHours: 168,
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });

    expect(lanes).toHaveLength(1);
    expect(lanes[0]?.stackedBars).toEqual([{ id: 'weekly', label: 'High Usage', remaining: 34 }]);
    expect(lanes[0]?.anchorMs).toBeGreaterThan(now);
  });

  test('codex: keeps the weekly lane on the account quota instead of Spark quota', () => {
    const accountReset = at(2026, 7, 1, 20);
    const sparkReset = at(2026, 6, 29, 20);
    const lane = buildTimelineLane({
      ...base,
      provider: 'codex',
      quota: {
        status: 'success',
        windows: [
          {
            id: 'weekly',
            label: 'Weekly limit',
            usedPercent: 70,
            resetAtMs: accountReset,
            periodHours: 168,
          },
          {
            id: 'gpt-5-3-codex-spark-weekly-0',
            label: 'GPT-5.3-Codex-Spark weekly limit',
            usedPercent: 2,
            resetAtMs: sparkReset,
            periodHours: 168,
          },
        ],
      },
      maxPeriodHours: 14 * 24,
    });

    expect(lane.anchorMs).toBe(accountReset);
    expect(lane.periodHours).toBe(168);
    expect(lane.remaining).toBe(30);
  });

  test('codex: includes available reset credits with parseable expiry dates', () => {
    const expiresAt = '2026-08-02T12:00:00Z';
    const lane = buildTimelineLane({
      ...base,
      provider: 'codex',
      quota: {
        status: 'success',
        windows: [{ label: '7-day', usedPercent: 90, resetAtMs: 5000, periodHours: 168 }],
        rateLimitResetCredits: [
          {
            id: 'credit-1',
            status: 'available',
            grantedAt: '2026-07-01T12:00:00Z',
            expiresAt,
          },
          {
            id: 'spent',
            status: 'consumed',
            grantedAt: '2026-07-01T12:00:00Z',
            expiresAt,
          },
          { id: 'invalid', status: 'available', grantedAt: '', expiresAt: 'not-a-date' },
        ],
      },
    });

    expect(lane.resetCredits).toEqual([
      {
        id: 'credit-1',
        grantedAtMs: new Date('2026-07-01T12:00:00Z').getTime(),
        expiresAtMs: new Date(expiresAt).getTime(),
      },
    ]);
  });

  test('kimi: derives remaining from raw used/limit counts', () => {
    const lane = buildTimelineLane({
      ...base,
      provider: 'kimi',
      quota: {
        status: 'success',
        rows: [
          { label: 'Daily', used: 540, limit: 1000, resetAtMs: 5000, periodHours: 24 },
          { label: 'Monthly', used: 8100, limit: 30000, resetAtMs: 9000, periodHours: 720 },
        ],
      },
      // A fortnight fits the daily window but not the monthly one.
      maxPeriodHours: 14 * 24,
    });

    expect(lane.anchorMs).toBe(5000);
    expect(lane.remaining).toBe(46);
    expect(lane.limits).toEqual([
      { label: 'Daily', remaining: 46 },
      { label: 'Monthly', remaining: 73 },
    ]);
  });

  test('antigravity anchors on its bucket reset, with remaining from the fraction', () => {
    const lane = buildTimelineLane({
      ...base,
      provider: 'antigravity',
      quota: {
        status: 'success',
        groups: [
          {
            buckets: [
              { label: '5h', remainingFraction: 0.4, resetAtMs: 1000, periodHours: 5 },
              { label: 'Weekly', remainingFraction: 0.82, resetAtMs: 5000, periodHours: 168 },
            ],
          },
        ],
      },
      maxPeriodHours: 336,
    });

    // Longest window that fits wins, exactly as it does for claude/codex.
    expect(lane.anchorMs).toBe(5000);
    expect(lane.periodHours).toBe(168);
    // remainingFraction is REMAINING, so it is not inverted.
    expect(lane.remaining).toBe(82);
    expect(lane.limits).toEqual([]);
    expect(lane.compactHead).toBe(true);
  });

  test('antigravity buckets without a parseable reset do not anchor the lane', () => {
    const lane = buildTimelineLane({
      ...base,
      provider: 'antigravity',
      quota: {
        status: 'success',
        groups: [{ buckets: [{ label: '5h', remainingFraction: 0.4, resetAtMs: null }] }],
      },
    });
    expect(lane.anchorMs).toBeNull();
    expect(lane.limits).toEqual([]);
  });

  test('xai anchors on the weekly limit, with per-product limits', () => {
    const lane = buildTimelineLane({
      ...base,
      provider: 'xai',
      quota: {
        status: 'success',
        billing: {
          periodType: 'weekly',
          usagePercent: 5,
          resetAtMs: 9000,
          periodHours: 168,
          productUsage: [
            { product: 'GrokBuild', usagePercent: 5 },
            { product: 'GrokChat', usagePercent: null },
          ],
        },
      },
    });

    expect(lane.anchorMs).toBe(9000);
    expect(lane.periodHours).toBe(168);
    expect(lane.remaining).toBe(95);
    // GrokChat has no percentage, so it is not summarized.
    expect(lane.limits).toEqual([{ label: 'GrokBuild', remaining: 95 }]);
  });

  test('xai: monthly period produces no window; unknown period with usable reset creates a lane', () => {
    // Monthly is a billing cycle, never a quota window.
    const monthly = buildTimelineLane({
      ...base,
      provider: 'xai',
      quota: {
        status: 'success',
        billing: { periodType: 'monthly', usagePercent: 69, resetAtMs: 9000, periodHours: 720 },
      },
    });
    expect(monthly.anchorMs).toBeNull();
    expect(laneHasWindow(monthly)).toBe(false);

    // Unknown period with a usable reset still gets a lane (paid-health fallback).
    const unknown = buildTimelineLane({
      ...base,
      provider: 'xai',
      quota: {
        status: 'success',
        billing: { periodType: 'unknown', usagePercent: 69, resetAtMs: 9000, periodHours: 720 },
      },
    });
    expect(unknown.anchorMs).toBe(9000);
    expect(laneHasWindow(unknown)).toBe(true);
  });

  test('xai defaults to a 7-day period when the payload states no start', () => {
    const lane = buildTimelineLane({
      ...base,
      provider: 'xai',
      quota: {
        status: 'success',
        billing: { periodType: 'weekly', usagePercent: 5, resetAtMs: 9000, periodHours: null },
      },
    });
    expect(lane.periodHours).toBe(24 * 7);
  });

  test('laneHasWindow drops only lanes that can never draw a bar', () => {
    const drawable = buildTimelineLane({
      ...base,
      provider: 'claude',
      quota: {
        status: 'success',
        windows: [{ label: '7-day', usedPercent: 10, resetAtMs: 5000, periodHours: 168 }],
      },
    });
    expect(laneHasWindow(drawable)).toBe(true);
    // Unloaded quota has nothing to show yet, so it takes no row.
    expect(
      laneHasWindow(buildTimelineLane({ ...base, provider: 'claude', quota: undefined }))
    ).toBe(false);
  });

  test('providers with no usable reset produce an empty lane, not a dropped one', () => {
    // buildTimelineLane always returns a lane; dropping is the caller's job via
    // laneHasWindow, so the two concerns stay separately testable.
    for (const provider of ['antigravity', 'xai'] as const) {
      const lane = buildTimelineLane({
        ...base,
        provider,
        quota: { status: 'success', groups: [] },
      });
      expect(lane.name).toBe('a.json');
      expect(lane.anchorMs).toBeNull();
      expect(lane.limits).toEqual([]);
    }
  });

  test('unloaded or errored quota produces an empty lane', () => {
    expect(
      buildTimelineLane({ ...base, provider: 'claude', quota: undefined }).anchorMs
    ).toBeNull();
    expect(
      buildTimelineLane({ ...base, provider: 'claude', quota: { status: 'error' } }).anchorMs
    ).toBeNull();
  });

  test('windows without a reset instant do not anchor the lane', () => {
    const lane = buildTimelineLane({
      ...base,
      provider: 'claude',
      quota: {
        status: 'success',
        windows: [{ label: '7-day', usedPercent: 50, resetAtMs: null, periodHours: 168 }],
      },
    });
    expect(lane.anchorMs).toBeNull();
  });
});

describe('zoom and quota clock regressions', () => {
  const reset = Date.parse('2026-09-16T02:00:00-05:00');
  const now = Date.parse('2026-09-13T10:00:00-05:00');
  const window = { startMs: reset - 7 * DAY_MS, endMs: reset };

  test('Wednesday 02:00 quota is 62% elapsed on Sunday, independent of zoom', () => {
    expect(scheduledRemainingAt(now, window.startMs, reset)).toBe(38);
    expect(85).toBeGreaterThan(scheduledRemainingAt(now, window.startMs, reset)!);
    const lane: TimelineLane = {
      name: 'Claude',
      displayName: 'Claude',
      provider: 'claude',
      anchorMs: reset,
      periodHours: 168,
      remaining: 85,
      limits: [],
      resetCredits: [],
    };
    const fitted = currentWindowSpan([lane], now, 15);
    for (let days = 3; days <= 30; days += 1) {
      const span = zoomCurrentSpan(fitted, now, 'weekly', days);
      expect(span.startMs).toBeLessThanOrEqual(now);
      expect(span.endMs).toBeGreaterThan(now);
      const live = projectLane(lane, span.startMs, span.endMs, now, 'weekly').find(
        (w) => w.state === 'live'
      )!;
      expect(live.startMs).toBe(window.startMs);
      expect(live.endMs).toBe(reset);
      expect(live.remaining).toBe(85);
      expect(scheduledRemainingAt(now, live.startMs, live.endMs)).toBe(38);
    }
  });

  test('zooming out reveals earlier days without snapping today to the left edge', () => {
    const lane: TimelineLane = {
      name: 'Claude',
      displayName: 'Claude',
      provider: 'claude',
      anchorMs: reset,
      periodHours: 168,
      remaining: 85,
      limits: [],
      resetCredits: [],
    };
    const fitted = currentWindowSpan([lane], now, 15);
    const narrow = zoomCurrentSpan(fitted, now, 'weekly', 7);
    const wide = zoomCurrentSpan(fitted, now, 'weekly', 30);

    // Zooming out must open up history to the left: today is never pinned as
    // the earliest visible day.
    expect(narrow.startMs).toBeLessThan(startOfDay(now));
    expect(wide.startMs).toBeLessThan(narrow.startMs);
    // And it must also extend the future to the right.
    expect(wide.endMs).toBeGreaterThan(narrow.endMs);
    // The current moment keeps roughly its relative position in the span.
    const fractionOf = (span: { startMs: number; endMs: number }) =>
      (now - span.startMs) / (span.endMs - span.startMs);
    expect(Math.abs(fractionOf(wide) - fractionOf(narrow))).toBeLessThan(0.2);
    expect(
      projectLane(lane, narrow.startMs, narrow.endMs, now, 'weekly').filter(
        (w) => w.state === 'next'
      ).length
    ).toBeLessThan(
      projectLane(lane, wide.startMs, wide.endMs, now, 'weekly').filter((w) => w.state === 'next')
        .length
    );
  });

  test('zoom keeps the date at the viewed viewport position through out-and-back changes', () => {
    const initial = {
      startMs: Date.parse('2026-09-01T00:00:00-05:00'),
      endMs: Date.parse('2026-09-21T00:00:00-05:00'),
      days: 20,
    };
    const viewedPosition = 0.72;
    const viewedAt = initial.startMs + (initial.endMs - initial.startMs) * viewedPosition;
    const zoomedOut = zoomSpanAtAnchor(initial, viewedAt, viewedPosition, 'weekly', 30);
    const zoomedBack = zoomSpanAtAnchor(zoomedOut, viewedAt, viewedPosition, 'weekly', 7);

    for (const span of [zoomedOut, zoomedBack]) {
      const restoredAt = span.startMs + (span.endMs - span.startMs) * viewedPosition;
      // Calendar alignment rounds the span to midnight, but the viewed date
      // remains at the same on-screen position within one calendar day.
      expect(Math.abs(restoredAt - viewedAt)).toBeLessThanOrEqual(DAY_MS);
    }
    expect(zoomedOut.startMs).toBeLessThan(initial.startMs);
    expect(zoomedBack.startMs).toBeGreaterThan(zoomedOut.startMs);
  });

  test('the rendered span extends far enough to show the full next weekly window', () => {
    const lane: TimelineLane = {
      name: 'Claude',
      displayName: 'Claude',
      provider: 'claude',
      anchorMs: reset,
      periodHours: 168,
      remaining: 85,
      limits: [],
      resetCredits: [],
    };
    const fitted = currentWindowSpan([lane], now, 15);
    const span = extendSpanToCoverNextWindows(fitted, [lane], now);
    // The window that opens at the next reset (reset + 7d) is fully inside.
    expect(span.endMs).toBeGreaterThanOrEqual(reset + 7 * DAY_MS);
    const projected = projectLane(lane, span.startMs, span.endMs, now, 'weekly');
    const next = projected.filter((w) => w.state === 'next');
    expect(next.length).toBeGreaterThanOrEqual(1);
    // A fully-visible next window is not clipped at the span edge: its drawn
    // geometry ends strictly inside the span and covers ~the whole period.
    const firstNext = next.find((w) => w.endMs === reset + 7 * DAY_MS)!;
    expect(firstNext).toBeDefined();
    expect(firstNext.leftPercent + firstNext.widthPercent).toBeLessThan(100);
    const drawnMs = (firstNext.widthPercent / 100) * (span.endMs - span.startMs);
    expect(drawnMs).toBeGreaterThanOrEqual(6.9 * DAY_MS);
  });

  test('clipped usage ends at the original window position, never restarts at the viewport', () => {
    expect(visibleUsedPercent(window, 85, now - DAY_MS, reset + DAY_MS)).toBe(0);
    expect(visibleUsedPercent(window, 50, window.startMs + 2 * DAY_MS, reset)).toBeCloseTo(30);
    expect(visibleUsedPercent(window, 50, window.startMs, window.startMs + DAY_MS)).toBe(100);
  });

  test('rejects non-finite periods and clocks without hanging or drawing invalid percentages', () => {
    expect(windowsIn(reset, Infinity, now, reset)).toEqual([]);
    expect(windowsIn(reset, HOUR_MS, now, Infinity)).toEqual([]);
    expect(scheduledRemainingAt(NaN, window.startMs, reset)).toBeNull();
    expect(clampTimelineZoomDays('weekly', NaN)).toBe(15);
  });

  test('failed refresh does not resurrect retained stacked readings as successful', () => {
    const lanes = buildTimelineLanes({
      name: 'Claude',
      displayName: 'Claude',
      provider: 'claude',
      quota: {
        status: 'error',
        windows: [{ id: 'seven-day-fable', resetAtMs: reset, periodHours: 168, usedPercent: 15 }],
      } as never,
      maxPeriodHours: Infinity,
    });
    expect(lanes[0].anchorMs).toBeNull();
    expect(lanes[0].stackedBars).toBeUndefined();
  });

  test('independent Claude pools keep their own reset clocks', () => {
    const lanes = buildTimelineLanes({
      name: 'Claude',
      displayName: 'Claude',
      provider: 'claude',
      quota: {
        status: 'success',
        windows: [
          { id: 'seven-day-fable', resetAtMs: reset, periodHours: 168, usedPercent: 15 },
          { id: 'seven-day', resetAtMs: reset + DAY_MS, periodHours: 168, usedPercent: 20 },
        ],
      } as never,
      maxPeriodHours: Infinity,
    });
    // All-models lane first, Fable lane second; each keeps its own clock.
    expect(lanes.map((lane) => lane.anchorMs)).toEqual([reset + DAY_MS, reset]);
    expect(lanes.map((lane) => lane.remaining)).toEqual([80, 85]);
  });
});
