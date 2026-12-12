import { describe, expect, test } from 'bun:test';
import { parseHistory, defaultDay, modelShares } from '../src/features/ledger/data';

const fixture = {
  generated_at: '2026-09-30T10:00:00-05:00',
  timezone: 'America/Chicago',
  days: [
    {
      day: '2026-09-29',
      tokens: 100,
      turns: 10,
      estimated_cost: 2,
      is_partial: false,
      models: [
        {
          model: 'luna',
          source: 'codex',
          tokens: 25,
          turns: 8,
          cost: 1,
          cost_per_turn: 0.125,
          cache_hit_rate: null,
        },
        {
          model: 'sonnet',
          source: 'claude',
          tokens: 75,
          turns: 2,
          cost: 1,
          cost_per_turn: 0.5,
          cache_hit_rate: 0.9,
        },
      ],
    },
    { day: '2026-09-30', tokens: 0, turns: 0, estimated_cost: 0, is_partial: true, models: [] },
  ],
};
describe('ledger history', () => {
  test('defaults to today including its incomplete totals', () => {
    expect(defaultDay(parseHistory(fixture).days)).toBe('2026-09-30');
  });
  test('preserves all models and changes mix denominator without changing totals', () => {
    const day = parseHistory(fixture).days[1];
    expect(day.tokens).toBe(100);
    expect(modelShares(day, 'tokens').map((r) => r.share)).toEqual([0.75, 0.25]);
    expect(modelShares(day, 'turns').map((r) => r.share)).toEqual([0.8, 0.2]);
    expect(day.models[0].cache_hit_rate).toBeNull();
  });
  test('empty history is explicit and zero denominator does not become NaN', () => {
    expect(defaultDay([])).toBe('');
    expect(parseHistory({ ...fixture, days: [] }).days).toEqual([]);
    expect(modelShares(parseHistory(fixture).days[0], 'tokens')).toEqual([]);
  });
  test('rejects missing totals, invalid dates and malformed responses', () => {
    expect(() => parseHistory('<html>offline</html>')).toThrow();
    expect(() =>
      parseHistory({ ...fixture, days: [{ ...fixture.days[0], tokens: undefined }] })
    ).toThrow();
    expect(() =>
      parseHistory({ ...fixture, days: [{ ...fixture.days[0], day: '2026-02-30' }] })
    ).toThrow();
  });
});
