/**
 * When a Codex manual reset credit should be spent, and how fast the window
 * must burn to get there.
 */

import { describe, expect, test } from 'bun:test';
import { SPEND_NOW_REMAINING_PERCENT, planResetCreditUse } from '@/features/quota/resetCreditPlan';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';

// Monday 2026-09-28 10:00 local. Weekly reset Saturday 12:00, credit expires Sunday.
const NOW = new Date(2026, 8, 28, 10).getTime();
const WEEKLY_RESET = new Date(2026, 9, 3, 12).getTime();
const CREDIT_EXPIRY = new Date(2026, 9, 4, 15).getTime();
const iso = (ms: number) => new Date(ms).toISOString();

const weekly = {
  id: 'weekly',
  resetAtMs: WEEKLY_RESET,
  periodHours: 168,
  usedPercent: 38,
};
const fiveHour = { id: 'five-hour', resetAtMs: NOW + 2 * HOUR_MS, periodHours: 5, usedPercent: 80 };

const quota = {
  status: 'success',
  windows: [fiveHour, weekly],
  rateLimitResetCredits: [{ id: 'credit-a', status: 'available', expiresAt: iso(CREDIT_EXPIRY) }],
};

describe('planResetCreditUse', () => {
  test('returns nothing without a loaded card or an available credit', () => {
    expect(planResetCreditUse({ ...quota, status: 'loading' }, NOW)).toBeNull();
    expect(planResetCreditUse({ ...quota, rateLimitResetCredits: [] }, NOW)).toBeNull();
    expect(
      planResetCreditUse(
        {
          ...quota,
          rateLimitResetCredits: [
            { id: 'used', status: 'consumed', expiresAt: iso(CREDIT_EXPIRY) },
          ],
        },
        NOW
      )
    ).toBeNull();
  });

  test('a credit outliving the weekly reset is wasted at the reset, not at its expiry', () => {
    const plan = planResetCreditUse(quota, NOW);
    expect(plan).not.toBeNull();
    expect(plan?.creditRowId).toBe('credit-a');
    expect(plan?.creditIndex).toBe(1);
    expect(plan?.windowId).toBe('weekly');
    expect(plan?.wasteReason).toBe('reset');
    expect(plan?.wasteAtMs).toBe(WEEKLY_RESET);
  });

  test('the use-by target is halfway from the anchor to the expiry', () => {
    const plan = planResetCreditUse(quota, NOW);
    // Monday 10:00 to Sunday 15:00 is 149 hours; halfway lands Thursday 16:30.
    expect(plan?.useByMs).toBe(NOW + (CREDIT_EXPIRY - NOW) / 2);
    expect(new Date(plan!.useByMs).getDay()).toBe(4);
    expect(plan?.phase).toBe('burn');
  });

  test('an earlier anchor holds the target still as the clock advances', () => {
    const first = planResetCreditUse(quota, NOW);
    const later = planResetCreditUse(quota, NOW + DAY_MS, NOW);
    expect(later?.useByMs).toBe(first!.useByMs);
  });

  test('the target never lands after the hard stop', () => {
    const far = {
      ...quota,
      rateLimitResetCredits: [
        { id: 'far', status: 'available', expiresAt: iso(WEEKLY_RESET + 12 * DAY_MS) },
      ],
    };
    const plan = planResetCreditUse(far, NOW);
    expect(plan?.useByMs).toBe(WEEKLY_RESET);
  });

  test('burn pace spreads the remaining share over the runway to the target', () => {
    const plan = planResetCreditUse(quota, NOW);
    const runwayDays = (plan!.useByMs - NOW) / DAY_MS;
    expect(plan?.remainingPercent).toBe(62);
    expect(plan?.burnPerDayPercent).toBeCloseTo(62 / runwayDays, 6);
  });

  test('a credit expiring before the weekly reset is governed by its expiry', () => {
    const early = {
      ...quota,
      rateLimitResetCredits: [
        { id: 'credit-b', status: 'available', expiresAt: iso(NOW + 2 * DAY_MS) },
      ],
    };
    // Anchored three days ago: halfway to a stop two days out is already behind us.
    const plan = planResetCreditUse(early, NOW, NOW - 3 * DAY_MS);
    expect(plan?.wasteReason).toBe('expiry');
    expect(plan?.wasteAtMs).toBe(NOW + 2 * DAY_MS);
    expect(plan?.useByMs).toBe(NOW);
    expect(plan?.phase).toBe('late');
    expect(plan?.burnPerDayPercent).toBe(62);
  });

  test('plans against the soonest-expiring available credit', () => {
    const two = {
      ...quota,
      rateLimitResetCredits: [
        { id: 'later', status: 'available', expiresAt: iso(NOW + 20 * DAY_MS) },
        { id: 'sooner', status: 'available', expiresAt: iso(CREDIT_EXPIRY) },
      ],
    };
    const plan = planResetCreditUse(two, NOW);
    expect(plan?.creditRowId).toBe('sooner');
    expect(plan?.creditIndex).toBe(2);
  });

  test('says spend now once the window is nearly empty', () => {
    const drained = {
      ...quota,
      windows: [fiveHour, { ...weekly, usedPercent: 100 - SPEND_NOW_REMAINING_PERCENT }],
    };
    expect(planResetCreditUse(drained, NOW)?.phase).toBe('spend');
  });

  test('ignores the 5-hour pacing window and hidden Spark windows', () => {
    const noWeekly = { ...quota, windows: [fiveHour] };
    expect(planResetCreditUse(noWeekly, NOW)).toBeNull();

    const spark = {
      ...quota,
      windows: [fiveHour, { ...weekly, id: 'gpt-5-3-codex-spark-weekly-0', periodHours: 336 }],
    };
    expect(planResetCreditUse(spark, NOW)).toBeNull();
  });

  test('keeps an unknown remaining share unknown rather than zero', () => {
    const blank = { ...quota, windows: [fiveHour, { ...weekly, usedPercent: null }] };
    const plan = planResetCreditUse(blank, NOW);
    expect(plan?.remainingPercent).toBeNull();
    expect(plan?.burnPerDayPercent).toBeNull();
    expect(plan?.phase).toBe('burn');
  });
});
