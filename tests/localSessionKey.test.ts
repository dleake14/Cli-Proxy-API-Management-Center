import { describe, expect, test } from 'bun:test';
import { fetchLocalSessionKey } from '../src/utils/localSessionKey';

const reply = (status: number, body: unknown) =>
  (async () =>
    new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('fetchLocalSessionKey', () => {
  test('returns the trimmed key on 200', async () => {
    expect(await fetchLocalSessionKey(reply(200, { key: ' abc ' }))).toBe('abc');
  });

  test('returns null when the server refuses', async () => {
    expect(await fetchLocalSessionKey(reply(403, { key: 'leak' }))).toBeNull();
  });

  test('returns null on an empty key or a network error', async () => {
    expect(await fetchLocalSessionKey(reply(200, { key: '' }))).toBeNull();
    const boom = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await fetchLocalSessionKey(boom)).toBeNull();
  });
});
