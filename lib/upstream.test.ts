import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test, { type TestContext } from 'node:test';
import { GET as lookupDictionary } from '../app/api/dictionary/route.ts';
import { GET as lookupGenius } from '../app/api/genius/route.ts';
import { GET as searchSongs } from '../app/api/songs/route.ts';
import { dailyFallback } from './vocabulary.ts';
import { fetchUpstream } from './upstream.ts';

for (const host of ['api.tatoeba.org', 'api.datamuse.com', 'example.test', 'api.tatoeba.org.example.test']) {
  void test(`upstream requests to ${host} use host-specific headers and preserve a supplied signal`, async t => {
    const signal = new AbortController().signal;
    const response = Response.json({});
    const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('user-agent'), host === 'api.tatoeba.org' ? 'Lyricards (+https://lyricards.donquijote0103.workers.dev)' : null);
      assert.equal(headers.get('accept'), 'application/json');
      assert.deepEqual([...headers.keys()], host === 'api.tatoeba.org' ? ['accept', 'user-agent'] : ['accept']);
      assert.ok(init?.signal instanceof AbortSignal);
      return response;
    });
    assert.equal(await fetchUpstream(`https://${host}/default`), response);
    assert.equal(await fetchUpstream(`https://${host}/deadline`, signal), response);
    assert.equal(fetch.mock.calls[1].arguments[1]?.signal, signal);
  });
}

function mockUpstream(t: TestContext, respond: (host: string, expire: () => never, url: URL) => Response) {
  const deadlines = new Map<AbortSignal, AbortController>();
  const hosts: string[] = [];
  const timeout = t.mock.method(AbortSignal, 'timeout', (_delay: number) => {
    const controller = new AbortController();
    deadlines.set(controller.signal, controller);
    return controller.signal;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const parsedUrl = new URL(url);
    hosts.push(parsedUrl.hostname);
    return respond(parsedUrl.hostname, () => {
      const controller = init?.signal && deadlines.get(init.signal);
      const reason = new DOMException('Upstream deadline exceeded', 'TimeoutError');
      controller?.abort(reason);
      throw reason;
    }, parsedUrl);
  });
  return (expectedHosts: string[]) => {
    assert.deepEqual(hosts, expectedHosts);
    assert.deepEqual(timeout.mock.calls.map(call => call.arguments[0]), expectedHosts.map(() => 5_000));
    const requestSignals = fetch.mock.calls.map(call => call.arguments[1]?.signal);
    assert.deepEqual(requestSignals, [...deadlines.keys()]);
  };
}

void test('song search falls back when Deezer times out before headers', async t => {
  const song = { trackId: 1, trackName: 'Dream', artistName: 'Artist', artworkUrl100: 'cover', trackViewUrl: 'track' };
  const verifyRequests = mockUpstream(t, (host, expire) =>
    host === 'api.deezer.com' ? expire() : Response.json({ results: [song] }),
  );
  const response = await searchSongs(new Request('https://example.test/api/songs?q=dream'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { results: [song] });
  verifyRequests(['api.deezer.com', 'itunes.apple.com']);
});

for (const stalledHost of ['api.deezer.com', 'itunes.apple.com']) {
  void test(`song search returns an uncached error when ${stalledHost} times out and the other provider finds nothing`, async t => {
    const verifyRequests = mockUpstream(t, (host, expire) => {
      if (host === stalledHost) expire();
      return Response.json(host === 'api.deezer.com' ? { data: [] } : { results: [] });
    });
    const response = await searchSongs(new Request('https://example.test/api/songs?q=dream'));
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: 'Song search is unavailable.' });
    verifyRequests(['api.deezer.com', 'itunes.apple.com']);
  });
}

void test('song search can cache empty results when both providers succeed', async t => {
  const verifyRequests = mockUpstream(t, host => Response.json(host === 'api.deezer.com' ? { data: [] } : { results: [] }));
  const response = await searchSongs(new Request('https://example.test/api/songs?q=dream'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=60, s-maxage=300');
  assert.deepEqual(await response.json(), { results: [] });
  verifyRequests(['api.deezer.com', 'itunes.apple.com']);
});

void test('Genius tries the title-only query after the artist-qualified query times out', async t => {
  const queries: (string | null)[] = [];
  const url = 'https://genius.com/Artist-dream-lyrics';
  const verifyRequests = mockUpstream(t, (_host, expire, requestUrl) => {
    const query = requestUrl.searchParams.get('q');
    queries.push(query);
    if (query === 'dream Artist') expire();
    return Response.json({ response: { sections: [{ type: 'song', hits: [
      { type: 'song', result: { title: 'Dream', artist_names: 'Artist', url } },
    ] }] } });
  });
  const response = await lookupGenius(new Request('https://example.test/api/genius?song=dream&artist=Artist'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { url });
  assert.deepEqual(queries, ['dream Artist', 'dream']);
  verifyRequests(['genius.com', 'genius.com']);
});

void test('Genius prefers the selected artist among same-title songs in the fallback search', async t => {
  const url = 'https://genius.com/Adele-hello-lyrics';
  const verifyRequests = mockUpstream(t, (_host, _expire, requestUrl) => {
    const query = requestUrl.searchParams.get('q');
    if (query === 'Hello Adele') return Response.json({ response: { sections: [] } });
    assert.equal(query, 'Hello');
    return Response.json({ response: { sections: [{ type: 'song', hits: [
      { type: 'song', result: { title: 'Hello', artist_names: 'Lionel Richie', url: 'https://genius.com/Lionel-richie-hello-lyrics' } },
      { type: 'song', result: { title: 'Hello', artist_names: 'Adele', url } },
    ] }] } });
  });
  const response = await lookupGenius(new Request('https://example.test/api/genius?song=Hello&artist=Adele'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url });
  verifyRequests(['genius.com', 'genius.com']);
});

for (const [song, artist, expectedQuery] of [
  ['Peaches (feat. Daniel Caesar & Giveon)', 'Justin Bieber', 'Peaches Justin Bieber'],
  ['Old Town Road (feat. Billy Ray Cyrus) (Remix)', 'Lil Nas X', 'Old Town Road Lil Nas X'],
  ['Stay [with Justin Bieber]', 'The Kid LAROI', 'Stay The Kid LAROI'],
  ['Here Comes The Sun - Remastered 2009', 'The Beatles', 'Here Comes The Sun The Beatles'],
  ['Dream - Remix', 'Artist', 'Dream Artist'],
  ['Dream - Club Mix', 'Artist', 'Dream Artist'],
  ['Dream - Live at Wembley', 'Artist', 'Dream Artist'],
  ["(With You) I'm Born Again", 'Billy Preston & Syreeta', "(With You) I'm Born Again Billy Preston & Syreeta"],
]) {
  void test(`Genius matches "${song}" after dropping featured artists and version suffixes`, async t => {
    const queries: (string | null)[] = [];
    const title = expectedQuery.slice(0, -artist.length - 1);
    const url = `https://genius.com/${title.replace(/ /g, '-')}-lyrics`;
    const verifyRequests = mockUpstream(t, (_host, _expire, requestUrl) => {
      queries.push(requestUrl.searchParams.get('q'));
      return Response.json({ response: { sections: [{ type: 'song', hits: [
        { type: 'song', result: { title, artist_names: `${artist} (Ft. Someone)`, url } },
      ] }] } });
    });
    const response = await lookupGenius(new Request(`https://example.test/api/genius?song=${encodeURIComponent(song)}&artist=${encodeURIComponent(artist)}`));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { url });
    assert.deepEqual(queries, [expectedQuery]);
    verifyRequests(['genius.com']);
  });
}

void test('Genius keeps ordinary words after a dash and prefers the full title over the cleaned one', async t => {
  const pages: Record<string, string> = {
    Song: 'https://genius.com/Other-song-lyrics',
    'Song - Deliver Me': 'https://genius.com/Song-deliver-me-lyrics',
    'Song - Mixed Feelings': 'https://genius.com/Song-mixed-feelings-lyrics',
    'Song - Live Forever': 'https://genius.com/Song-live-forever-lyrics',
    'Song (With You)': 'https://genius.com/Song-with-you-lyrics',
  };
  mockUpstream(t, () => Response.json({ response: { sections: [{ type: 'song', hits: Object.entries(pages).map(([title, url]) => (
    { type: 'song', result: { title, artist_names: 'Artist', url } }
  )) }] } }));
  for (const title of Object.keys(pages).slice(1)) {
    const response = await lookupGenius(new Request(`https://example.test/api/genius?song=${encodeURIComponent(title)}&artist=Artist`));
    assert.deepEqual(await response.json(), { url: pages[title] }, title);
  }
});

for (const artistSearchTimesOut of [true, false]) {
  void test(`Genius distinguishes an incomplete search from no match (artist search times out: ${artistSearchTimesOut})`, async t => {
    const verifyRequests = mockUpstream(t, (_host, expire, url) => {
      if (artistSearchTimesOut && url.searchParams.get('q') === 'dream Artist') expire();
      return Response.json({ response: { sections: [] } });
    });
    const response = await lookupGenius(new Request('https://example.test/api/genius?song=dream&artist=Artist'));
    assert.equal(response.status, artistSearchTimesOut ? 502 : 404);
    assert.deepEqual(await response.json(), {
      error: artistSearchTimesOut ? 'Genius search is unavailable.' : 'No Genius lyrics page was found.',
    });
    verifyRequests(['genius.com', 'genius.com']);
  });
}

void test('Genius returns an upstream error when the response body times out', { timeout: 15_000 }, async t => {
  const upstream = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.write('{');
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => {
    upstream.close();
    upstream.closeAllConnections();
  });
  const address = upstream.address();
  assert.ok(address && typeof address !== 'string');

  const fetch = globalThis.fetch;
  let upstreamStatus: number | undefined;
  const redirectedFetch = t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    const response = await fetch(`http://127.0.0.1:${address.port}`, init);
    upstreamStatus = response.status;
    return response;
  });
  const response = await lookupGenius(new Request('https://example.test/api/genius?song=dream'));
  assert.equal(upstreamStatus, 200, 'fetch received headers before the body timed out');
  const signal = redirectedFetch.mock.calls[0]?.arguments[1]?.signal;
  assert.ok(signal?.aborted && signal.reason instanceof DOMException);
  assert.equal(signal.reason.name, 'TimeoutError');
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { error: 'Genius search is unavailable.' });
});

void test('dictionary retries a timed-out sentence request, then uses a local example', async t => {
  const verifyRequests = mockUpstream(t, (host, expire) => host === 'api.datamuse.com'
    ? Response.json([{ word: 'dream', defs: ['n\tA hope.'] }])
    : expire(),
  );
  const response = await lookupDictionary(new Request('https://example.test/api/dictionary?word=dream'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    word: 'dream', meanings: ['A hope.'], partOfSpeech: 'noun',
    example: dailyFallback('dream', 'noun'), exampleAuthor: '', exampleUrl: '',
  });
  verifyRequests(['api.datamuse.com', 'api.tatoeba.org', 'api.tatoeba.org']);
});

void test('dictionary returns a controlled error after both definition requests time out', async t => {
  const verifyRequests = mockUpstream(t, (host, expire) => host === 'api.datamuse.com'
    ? expire()
    : Response.json({ data: [] }),
  );
  const response = await lookupDictionary(new Request('https://example.test/api/dictionary?word=dream'));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'Dictionary service unavailable' });
  verifyRequests(['api.datamuse.com', 'api.tatoeba.org', 'api.datamuse.com']);
});
