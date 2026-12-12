/**
 * Provider bodies rendered end-to-end.
 *
 * Bodies receive their class map as a prop and import no stylesheet, so unlike
 * QuotaCard they can be rendered directly here — which is the only place the
 * "absolute plus countdown" pairing is checked as actual markup rather than as
 * a formatter's return value.
 */

import { beforeAll, describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from '@/i18n';
import { AntigravityQuotaBody } from '@/features/quota/providers/antigravity/AntigravityQuotaBody';
import { CodexQuotaBody } from '@/features/quota/providers/codex/CodexQuotaBody';
import { ClaudeQuotaBody } from '@/features/quota/providers/claude/ClaudeQuotaBody';
import { KimiQuotaBody } from '@/features/quota/providers/kimi/KimiQuotaBody';
import { MuseQuotaBody } from '@/features/quota/providers/muse/MuseQuotaBody';
import { XaiQuotaBody } from '@/features/quota/providers/xai/XaiQuotaBody';
import { QUOTA_CLASS_KEYS, bindQuotaClasses } from '@/features/quota/types';
import { formatInstantShort } from '@/utils/quota';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';
import type {
  AntigravityQuotaState,
  ClaudeQuotaState,
  CodexQuotaState,
  KimiQuotaState,
  MuseQuotaState,
  XaiQuotaState,
} from '@/types';

const classes = bindQuotaClasses(
  Object.fromEntries(QUOTA_CLASS_KEYS.map((key) => [key, key])),
  'test-host'
);

/**
 * useNow() freezes to module-load time under renderToStaticMarkup (it reads
 * getServerSnapshot), so instants are placed relative to the real clock.
 */
const now = Date.now();

// The i18n fallback is zh-CN; pin English so the countdown assertions read.
beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('CodexQuotaBody', () => {
  const quota: CodexQuotaState = {
    status: 'success',
    planType: 'pro',
    windows: [
      {
        id: 'primary',
        label: '5-hour limit',
        usedPercent: 38,
        resetLabel: '08-02 18:00',
        resetAtMs: now + 3 * HOUR_MS,
        periodHours: 5,
      },
    ],
    rateLimitResetCredits: [
      {
        id: 'credit-1',
        status: 'available',
        grantedAt: new Date(now - DAY_MS).toISOString(),
        expiresAt: new Date(now + 11 * DAY_MS).toISOString(),
      },
    ],
    rateLimitResetCreditsAvailableCount: 1,
  };

  test('renders a window reset as absolute plus countdown', () => {
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota, classes }));

    expect(markup).toContain('08-02 18:00');
    expect(markup).toContain('quotaResetRelative');
    expect(markup).toMatch(/3 hours/);
  });

  test('renders reset-credit expiry in local time with a countdown', () => {
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota, classes }));

    expect(markup).toContain(formatInstantShort(now + 11 * DAY_MS));
    expect(markup).toMatch(/11 days/);
  });

  test('highlights a credit expiring within the final hour', () => {
    const creditFirst: CodexQuotaState = {
      ...quota,
      windows: [{ ...quota.windows[0], resetAtMs: now + 5 * DAY_MS }],
      rateLimitResetCredits: [
        {
          id: 'credit-1',
          status: 'available',
          grantedAt: new Date(now - DAY_MS).toISOString(),
          expiresAt: new Date(now + 30 * 60_000).toISOString(),
        },
      ],
    };
    const markup = renderToStaticMarkup(
      createElement(CodexQuotaBody, { quota: creditFirst, classes })
    );

    expect(markup).toContain('codexResetCreditRowSoon');
    expect(markup).not.toContain('quotaRowSoon');
  });

  test('does not emphasize a reset countdown more than one hour away', () => {
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota, classes }));

    expect(markup).not.toContain('quotaRowSoon');
    expect(markup).not.toContain('quotaResetRelativeSoon');
    expect(markup).not.toContain('codexResetCreditRowSoon');
  });

  test('emphasizes a reset countdown within the final hour', () => {
    const urgent: CodexQuotaState = {
      ...quota,
      windows: [{ ...quota.windows[0], resetAtMs: now + 30 * 60_000 }],
    };
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota: urgent, classes }));

    expect(markup).toContain('quotaResetRelativeSoon');
  });

  test('highlights nothing once every instant is in the past', () => {
    const stale: CodexQuotaState = {
      ...quota,
      windows: [{ ...quota.windows[0], resetAtMs: now - HOUR_MS }],
      rateLimitResetCredits: [],
      rateLimitResetCreditsAvailableCount: null,
    };
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota: stale, classes }));

    expect(markup).not.toContain('Soon');
  });

  test('shows no spend-by plan when only the 5-hour window is known', () => {
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota, classes }));

    expect(markup).not.toContain('codexResetPlan');
  });

  test('plans the soonest credit against the weekly reset with a burn pace', () => {
    const weeklyReset = now + 5 * DAY_MS;
    const planned: CodexQuotaState = {
      ...quota,
      windows: [
        ...quota.windows,
        {
          id: 'weekly',
          label: 'Weekly limit',
          usedPercent: 40,
          resetLabel: formatInstantShort(weeklyReset),
          resetAtMs: weeklyReset,
          periodHours: 168,
        },
      ],
    };
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota: planned, classes }));

    // Credit expires 11 days out, after the reset: the reset is the hard stop,
    // and halfway to the expiry (5.5 days) would pass it, so the target is capped there.
    expect(markup).toContain('data-reset-plan-phase="burn"');
    expect(markup).toContain(`Use it up by ${formatInstantShort(weeklyReset)}, then spend reset 1`);
    expect(markup).toContain('Reset worth nothing after the weekly reset');
    expect(markup).toContain(formatInstantShort(weeklyReset));
    expect(markup).toMatch(/60% left · about \d+%\/day/);
    expect(markup).not.toContain('codexResetPlanUrgent');
  });

  test('turns urgent once the weekly window is nearly spent', () => {
    const weeklyReset = now + 5 * DAY_MS;
    const drained: CodexQuotaState = {
      ...quota,
      windows: [
        ...quota.windows,
        {
          id: 'weekly',
          label: 'Weekly limit',
          usedPercent: 95,
          resetLabel: formatInstantShort(weeklyReset),
          resetAtMs: weeklyReset,
          periodHours: 168,
        },
      ],
    };
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota: drained, classes }));

    expect(markup).toContain('data-reset-plan-phase="spend"');
    expect(markup).toContain('codexResetPlanUrgent');
    expect(markup).toContain('a good time to spend the reset');
  });

  test('keeps the baked label alone when the store entry predates resetAtMs', () => {
    const stale: CodexQuotaState = {
      ...quota,
      windows: [{ ...quota.windows[0], resetAtMs: undefined, periodHours: undefined }],
      rateLimitResetCredits: [],
      rateLimitResetCreditsAvailableCount: null,
    };
    const markup = renderToStaticMarkup(createElement(CodexQuotaBody, { quota: stale, classes }));

    expect(markup).toContain('08-02 18:00');
    expect(markup).not.toContain('quotaResetRelative');
  });

  test('hides Spark windows while keeping the primary Codex window visible', () => {
    const markup = renderToStaticMarkup(
      createElement(CodexQuotaBody, {
        quota: {
          ...quota,
          windows: [
            ...quota.windows,
            {
              id: 'gpt-5-3-codex-spark-weekly-0',
              label: 'GPT-5.3-Codex-Spark weekly limit',
              usedPercent: 0,
              resetLabel: '08-02 19:00',
              resetAtMs: now + 4 * HOUR_MS,
              periodHours: 168,
            },
          ],
        },
        classes,
      })
    );

    expect(markup).toContain('5-hour limit');
    expect(markup).not.toContain('GPT-5.3-Codex-Spark');
  });
});

describe('KimiQuotaBody', () => {
  test('renders the concrete reset time alongside its countdown', () => {
    const resetAtMs = now + 3 * HOUR_MS;
    const quota: KimiQuotaState = {
      status: 'success',
      rows: [
        {
          id: 'summary',
          label: 'Weekly limit',
          used: 34,
          limit: 100,
          resetHint: '3h',
          resetAtMs,
          periodHours: 168,
        },
      ],
    };
    const markup = renderToStaticMarkup(createElement(KimiQuotaBody, { quota, classes }));

    expect(markup).toContain(formatInstantShort(resetAtMs));
    expect(markup).toContain('quotaResetRelative');
    expect(markup).toMatch(/3 hours/);
    expect(markup).not.toContain('resets in 3h');
  });
});

describe('ClaudeQuotaBody', () => {
  test('shows the weekly Fable gap with source and a routing cue', () => {
    const resetAtMs = now + 4 * DAY_MS;
    const quota: ClaudeQuotaState = {
      status: 'success',
      readAtMs: now,
      windows: [
        { id: 'seven-day', label: 'All models', usedPercent: 80, resetLabel: '', resetAtMs },
        { id: 'seven-day-fable', label: 'Fable', usedPercent: 35, resetLabel: '', resetAtMs },
      ],
    };
    const markup = renderToStaticMarkup(createElement(ClaudeQuotaBody, { quota, classes }));
    expect(markup).toContain('Fable 35% used');
    expect(markup).toContain('All models 80% used');
    expect(markup).toContain('45 point gap');
    expect(markup).toContain('All-model quota is closer');
    expect(markup).toContain('Anthropic OAuth usage');
  });

  test('pairs each window reset with a countdown', () => {
    const quota: ClaudeQuotaState = {
      status: 'success',
      windows: [
        {
          id: 'five_hour',
          label: '5-hour',
          usedPercent: 12,
          resetLabel: '08-02 17:00',
          resetAtMs: now + 2 * HOUR_MS,
          periodHours: 5,
        },
        {
          id: 'seven_day',
          label: '7-day',
          usedPercent: 60,
          resetLabel: '08-06 04:00',
          resetAtMs: now + 4 * DAY_MS,
          periodHours: 168,
        },
      ],
    };
    const markup = renderToStaticMarkup(createElement(ClaudeQuotaBody, { quota, classes }));

    expect(markup).toContain('08-02 17:00');
    expect(markup).toContain('08-06 04:00');
    expect(markup).toMatch(/2 hours/);
    expect(markup).toMatch(/4 days/);
  });
});

describe('AntigravityQuotaBody', () => {
  test('keeps Gemini rows and hides the Claude and GPT group', () => {
    const quota: AntigravityQuotaState = {
      status: 'success',
      groups: [
        {
          id: 'gemini',
          label: 'Gemini models',
          buckets: [
            {
              id: 'gemini-weekly',
              label: 'Weekly limit',
              remainingFraction: 0.8,
            },
          ],
        },
        {
          id: 'claude-gpt',
          label: 'Claude and GPT models',
          buckets: [
            {
              id: 'claude-gpt-weekly',
              label: 'Weekly limit',
              remainingFraction: 0.7,
            },
          ],
        },
      ],
      subscription: null,
    };
    const markup = renderToStaticMarkup(createElement(AntigravityQuotaBody, { quota, classes }));

    expect(markup).toContain('Gemini models');
    expect(markup).not.toContain('Claude and GPT models');
  });
});

describe('MuseQuotaBody', () => {
  test('shows the source used percentage when High Usage is exhausted', () => {
    const quota: MuseQuotaState = {
      status: 'success',
      rows: [
        {
          id: 'weekly',
          label: 'High Usage',
          used: 100,
          limit: 100,
          resetAtMs: now + HOUR_MS,
          periodHours: 168,
        },
      ],
    };
    const markup = renderToStaticMarkup(createElement(MuseQuotaBody, { quota, classes }));

    expect(markup).toContain('High Usage');
    expect(markup).toContain('100% used');
    expect(markup).toContain('style="width:0%;--meter-index:0"');
  });
});

describe('XaiQuotaBody', () => {
  test('hides Imagine product usage and monthly credits', () => {
    const quota: XaiQuotaState = {
      status: 'success',
      billing: {
        mode: 'billing',
        periodType: 'weekly',
        usagePercent: 25,
        periodStart: '2030-08-01T00:00:00Z',
        periodEnd: '2030-08-08T00:00:00Z',
        productUsage: [
          { product: 'Grok', usagePercent: 25 },
          { product: 'Grok Imagine', usagePercent: 40 },
        ],
        monthlyLimitCents: 15000,
        usedCents: 2500,
        includedUsedCents: 2500,
        onDemandCapCents: 10000,
        onDemandUsedCents: 0,
        onDemandUsedPercent: 0,
        billingPeriodStart: '2030-08-01T00:00:00Z',
        billingPeriodEnd: '2030-09-01T00:00:00Z',
        usedPercent: 16.67,
      },
    };
    const markup = renderToStaticMarkup(createElement(XaiQuotaBody, { quota, classes }));

    expect(markup).toContain('Grok usage');
    expect(markup).not.toContain('Grok Imagine usage');
    expect(markup).not.toContain('Monthly credits');
  });
});
