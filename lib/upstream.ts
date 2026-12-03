const UPSTREAM_TIMEOUT_MS = 5_000;

export function fetchUpstream(url: string, signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (new URL(url).hostname === 'api.tatoeba.org') {
    headers['user-agent'] = 'Lyricards (+https://lyricards.donquijote0103.workers.dev)';
  }
  return fetch(url, {
    headers,
    signal,
  });
}
