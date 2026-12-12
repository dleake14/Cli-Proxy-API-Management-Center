/**
 * Fetch the management key from the local CPAMC dev server (/local-session-key).
 * The endpoint exists only on the trusted local Vite server; anywhere else it
 * returns 403/404 and the normal login form stays in place.
 */
export async function fetchLocalSessionKey(
  fetcher: typeof fetch = fetch,
  timeoutMs = 3000
): Promise<string | null> {
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetcher('/local-session-key', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { key?: unknown };
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    return key || null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
