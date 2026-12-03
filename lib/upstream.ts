const UPSTREAM_TIMEOUT_MS = 5_000;

export function fetchUpstream(url: string, signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)): Promise<Response> {
  return fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'Lyricards (+https://lyricards.donquijote0103.workers.dev)' },
    signal,
  });
}
