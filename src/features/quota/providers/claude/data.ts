/**
 * Claude 额度数据层：用量窗口 + 套餐 + 额外用量。
 * React-free / SCSS-free —— 由 tests/claudeFableQuota.test.ts 直接消费。
 */

import type { TFunction } from 'i18next';
import type {
  AuthFileItem,
  ClaudeExtraUsage,
  ClaudeProfileResponse,
  ClaudeQuotaState,
  ClaudeQuotaWindow,
  ClaudeUsagePayload,
} from '@/types';
import { apiCallApi, getApiCallErrorMessage } from '@/services/api';
import {
  CLAUDE_PROFILE_URL,
  CLAUDE_USAGE_URL,
  CLAUDE_REQUEST_HEADERS,
  CLAUDE_USAGE_WINDOW_KEYS,
  claudePeriodHours,
  normalizeNumberValue,
  normalizeStringValue,
  parseClaudeUsagePayload,
  formatQuotaResetTime,
  resolveResetMs,
  createStatusError,
  isClaudeFile,
  isDisabledAuthFile,
} from '@/utils/quota';
import { normalizeAuthIndex } from '@/utils/authIndex';
import type { QuotaProviderData } from '../types';

export type ClaudeQuotaData = {
  windows: ClaudeQuotaWindow[];
  extraUsage?: ClaudeExtraUsage | null;
  planType?: string | null;
  readAtMs: number;
};

export type ClaudeWeeklyComparison = {
  fableUsed: number;
  allUsed: number;
  gap: number;
  status: 'all_ahead' | 'fable_ahead' | 'even' | 'different_resets';
};

export const compareClaudeWeeklyUsage = (
  windows: ClaudeQuotaWindow[]
): ClaudeWeeklyComparison | null => {
  const fable = windows.find((window) => window.id === 'seven-day-fable');
  const all = windows.find((window) => window.id === 'seven-day');
  if (!fable || !all || fable.usedPercent === null || all.usedPercent === null) return null;
  if (!Number.isFinite(fable.usedPercent) || !Number.isFinite(all.usedPercent)) return null;

  const fableUsed = Math.max(0, Math.min(100, fable.usedPercent));
  const allUsed = Math.max(0, Math.min(100, all.usedPercent));
  const gap = Math.round(Math.abs(allUsed - fableUsed));
  const sameReset =
    typeof fable.resetAtMs === 'number' &&
    typeof all.resetAtMs === 'number' &&
    fable.resetAtMs === all.resetAtMs;
  return {
    fableUsed,
    allUsed,
    gap,
    status: !sameReset
      ? 'different_resets'
      : allUsed > fableUsed
        ? 'all_ahead'
        : fableUsed > allUsed
          ? 'fable_ahead'
          : 'even',
  };
};

/** One percent of the Fable pool costs half a percent of the all-models pool. */
export const CLAUDE_FABLE_POINT_RATE = 0.5;
/** Fable cap as a share of weekly Claude usage (David, 2026-11-20: cost difference). */
export const CLAUDE_FABLE_SHARE_CAP = 20;

export type ClaudeFableShare = {
  fableUsed: number;
  allUsed: number;
  /** Fable share of all-models Claude points used this week, 0-100; null before any use. */
  share: number | null;
  cap: number;
  /** Points over the cap; 0 when within it. */
  over: number;
  status: 'within_cap' | 'over_cap' | 'no_use';
  sameReset: boolean;
};

export const claudeFableShare = (windows: ClaudeQuotaWindow[]): ClaudeFableShare | null => {
  const fable = windows.find((window) => window.id === 'seven-day-fable');
  const all = windows.find((window) => window.id === 'seven-day');
  if (!fable || !all || fable.usedPercent === null || all.usedPercent === null) return null;
  if (!Number.isFinite(fable.usedPercent) || !Number.isFinite(all.usedPercent)) return null;

  const fableUsed = Math.max(0, Math.min(100, fable.usedPercent));
  const allUsed = Math.max(0, Math.min(100, all.usedPercent));
  const fablePoints = Math.min(fableUsed * CLAUDE_FABLE_POINT_RATE, allUsed);
  const share = allUsed > 0 ? (fablePoints / allUsed) * 100 : null;
  const over = share === null ? 0 : Math.max(0, share - CLAUDE_FABLE_SHARE_CAP);
  const sameReset =
    typeof fable.resetAtMs === 'number' &&
    typeof all.resetAtMs === 'number' &&
    fable.resetAtMs === all.resetAtMs;
  return {
    fableUsed,
    allUsed,
    share,
    cap: CLAUDE_FABLE_SHARE_CAP,
    over,
    status: share === null ? 'no_use' : over > 0 ? 'over_cap' : 'within_cap',
    sameReset,
  };
};

const findFableUsageLimit = (payload: ClaudeUsagePayload) => {
  if (!Array.isArray(payload.limits)) return null;

  const candidates = payload.limits.filter((limit) => {
    const kind = (normalizeStringValue(limit?.kind) ?? '').trim().toLowerCase();
    const modelName = (normalizeStringValue(limit?.scope?.model?.display_name) ?? '')
      .trim()
      .toLowerCase();
    const isFable = modelName === 'fable' || modelName === 'fable 5';
    return kind === 'weekly_scoped' && isFable && normalizeNumberValue(limit?.percent) !== null;
  });

  return candidates.find((limit) => limit.is_active === true) ?? candidates[0] ?? null;
};

export const buildClaudeQuotaWindows = (
  payload: ClaudeUsagePayload,
  t: TFunction
): ClaudeQuotaWindow[] => {
  const windows: ClaudeQuotaWindow[] = [];
  const fableLimit = findFableUsageLimit(payload);

  for (const { key, id, labelKey } of CLAUDE_USAGE_WINDOW_KEYS) {
    if (key === 'iguana_necktie' && fableLimit) continue;
    const window = payload[key as keyof ClaudeUsagePayload];
    if (!window || typeof window !== 'object' || !('utilization' in window)) continue;
    const typedWindow = window as { utilization: number; resets_at: string | null };
    const usedPercent = normalizeNumberValue(typedWindow.utilization);
    const resetLabel = formatQuotaResetTime(typedWindow.resets_at ?? undefined);
    windows.push({
      id,
      label: t(labelKey),
      labelKey,
      usedPercent,
      resetLabel,
      // Claude states the period nowhere in the payload, so it comes from the
      // key: `five_hour` is the rolling window, everything else is weekly.
      resetAtMs: resolveResetMs([typedWindow.resets_at]),
      periodHours: claudePeriodHours(key),
    });
  }

  if (fableLimit && payload.iguana_necktie) {
    const bucket = payload.iguana_necktie;
    const usedPercent = normalizeNumberValue(bucket.utilization);
    if (usedPercent !== null) {
      windows.push({
        id: 'provider-bucket-iguana-necktie',
        label: t('claude_quota.iguana_necktie'),
        labelKey: 'claude_quota.iguana_necktie',
        usedPercent,
        resetLabel: formatQuotaResetTime(bucket.resets_at ?? undefined),
        resetAtMs: resolveResetMs([bucket.resets_at]),
        // This API bucket has an expiry but declares no recurring window length.
        periodHours: null,
      });
    }
  }

  if (fableLimit) {
    const usedPercent = normalizeNumberValue(fableLimit.percent);
    if (usedPercent !== null) {
      windows.push({
        id: 'seven-day-fable',
        label: t('claude_quota.seven_day_fable'),
        labelKey: 'claude_quota.seven_day_fable',
        usedPercent,
        resetLabel: formatQuotaResetTime(fableLimit.resets_at ?? undefined),
        // `weekly_scoped` is a 7-day window by definition, so the timeline can
        // place this row alongside the ones derived from the named keys.
        resetAtMs: resolveResetMs([fableLimit.resets_at]),
        periodHours: claudePeriodHours('seven_day'),
      });
    }
  }

  return windows;
};

const normalizeFlagValue = (value: unknown): boolean | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'y', 'on'].includes(trimmed)) return true;
    if (['false', '0', 'no', 'n', 'off'].includes(trimmed)) return false;
  }
  return undefined;
};

const parseClaudeProfilePayload = (payload: unknown): ClaudeProfileResponse | null => {
  if (payload === undefined || payload === null) return null;
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed) as ClaudeProfileResponse;
    } catch {
      return null;
    }
  }
  if (typeof payload === 'object') {
    return payload as ClaudeProfileResponse;
  }
  return null;
};

const resolveClaudePlanType = (profile: ClaudeProfileResponse | null): string | null => {
  if (!profile) return null;

  const hasClaudeMax = normalizeFlagValue(profile.account?.has_claude_max);
  if (hasClaudeMax) return 'plan_max';

  const hasClaudePro = normalizeFlagValue(profile.account?.has_claude_pro);
  if (hasClaudePro) return 'plan_pro';

  const organizationType = normalizeStringValue(
    profile.organization?.organization_type
  )?.toLowerCase();
  const subscriptionStatus = normalizeStringValue(
    profile.organization?.subscription_status
  )?.toLowerCase();

  if (organizationType === 'claude_team' && subscriptionStatus === 'active') {
    return 'plan_team';
  }

  if (hasClaudeMax === false && hasClaudePro === false) return 'plan_free';

  return null;
};

const fetchClaudeQuota = async (file: AuthFileItem, t: TFunction): Promise<ClaudeQuotaData> => {
  const rawAuthIndex = file['auth_index'] ?? file.authIndex;
  const authIndex = normalizeAuthIndex(rawAuthIndex);
  if (!authIndex) {
    throw new Error(t('claude_quota.missing_auth_index'));
  }

  const [usageResult, profileResult] = await Promise.allSettled([
    apiCallApi.request({
      authIndex,
      method: 'GET',
      url: CLAUDE_USAGE_URL,
      header: { ...CLAUDE_REQUEST_HEADERS },
    }),
    apiCallApi.request({
      authIndex,
      method: 'GET',
      url: CLAUDE_PROFILE_URL,
      header: { ...CLAUDE_REQUEST_HEADERS },
    }),
  ]);

  // This local account's proxy session can expire independently of Claude CLI.
  // The Usage bridge owns credentials and the poll budget; preserve its read time.
  let sidecar: { payload?: ClaudeUsagePayload; read_at_ms?: number; stale?: boolean } | null = null;
  if (
    file.name === 'claude-dleake14@gmail.com.json' &&
    (usageResult.status === 'rejected' || usageResult.value.statusCode >= 400)
  ) {
    try {
      const url = new URL('/claude-usage', window.location.href);
      if (url.port !== '8317') url.port = '5173';
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(25_000) });
      if (response.ok) sidecar = await response.json();
    } catch {
      // Retain the original provider failure if the local fallback is unavailable.
    }
  }
  if (sidecar?.payload && sidecar.stale === false && typeof sidecar.read_at_ms === 'number') {
    const windows = buildClaudeQuotaWindows(sidecar.payload, t);
    if (windows.length) {
      return { windows, readAtMs: sidecar.read_at_ms };
    }
  }
  if (usageResult.status === 'rejected') {
    throw usageResult.reason;
  }

  const result = usageResult.value;

  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw createStatusError(getApiCallErrorMessage(result), result.statusCode);
  }

  const payload = parseClaudeUsagePayload(result.body ?? result.bodyText);
  if (!payload) {
    throw new Error(t('claude_quota.empty_windows'));
  }

  const windows = buildClaudeQuotaWindows(payload, t);
  const planType =
    profileResult.status === 'fulfilled' &&
    profileResult.value.statusCode >= 200 &&
    profileResult.value.statusCode < 300
      ? resolveClaudePlanType(
          parseClaudeProfilePayload(profileResult.value.body ?? profileResult.value.bodyText)
        )
      : null;

  return { windows, extraUsage: payload.extra_usage, planType, readAtMs: Date.now() };
};

export const CLAUDE_CONFIG: QuotaProviderData<ClaudeQuotaState, ClaudeQuotaData> = {
  type: 'claude',
  i18nPrefix: 'claude_quota',
  filterFn: (file) => isClaudeFile(file) && !isDisabledAuthFile(file),
  fetchQuota: fetchClaudeQuota,
  storeSelector: (state) => state.claudeQuota,
  storeSetter: 'setClaudeQuota',
  buildLoadingState: () => ({ status: 'loading', windows: [] }),
  buildSuccessState: (data) => ({
    status: 'success',
    windows: data.windows,
    extraUsage: data.extraUsage,
    planType: data.planType,
    readAtMs: data.readAtMs,
  }),
  buildErrorState: (message, status) => ({
    status: 'error',
    windows: [],
    error: message,
    errorStatus: status,
  }),
};
