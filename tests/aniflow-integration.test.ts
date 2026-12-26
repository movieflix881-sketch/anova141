import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  aniFlowFormatMatches,
  aniFlowSeasonMatches,
  classifyAndNormalizeAniFlowSource,
  discoverAniFlowSourcesForEpisode,
  resolveAniFlowStream,
  enrichCardsWithAniFlowAvailability,
  getCachedAniFlowAvailabilityForAniList,
} from '../server/providers/adapters/aniflowAdapter.ts';
import { rewriteHlsPlaylist } from '../server/anivault/routes.ts';
import {
  aniFlowSeasonMatches as uiSeasonMatches,
  aniFlowInventoryCategory,
} from '../src/lib/multiServerEligibility.ts';

describe('AniFlow Integration: Sub/Dub Discovery, Identity, Multi-Audio Verification & HLS Proxy', () => {
  it('1. Sub-only anime ignores misleading root payload.audio="dub" and never returns Sub when Dub is requested', async () => {
    const subOnlyPlay = async (alId: number, ep: number) => ({
      ok: true,
      status: 200,
      data: {
        anilistId: alId,
        malId: 58939,
        title: 'Sakamoto Days',
        format: 'TV',
        season: 1,
        episode: ep,
        audio: 'dub', // misleading upstream root field!
        sources: [
          {
            id: 'katana-sub',
            serverName: 'Katana Sub',
            audio: 'sub',
            type: 'SUB',
            language: 'Japanese',
            m3u8: 'https://aniflow.anova.cc.cd/api/proxy/m3u8?url=https%3A%2F%2Fcdn.example.com%2Fsakamoto-sub.m3u8',
            isHls: true,
            subtitles: [
              { url: 'https://cdn.example.com/en.vtt', lang: 'en', label: 'English', default: true },
              { url: 'https://cdn.example.com/thumbnails.vtt', lang: 'thumbnails', label: 'Thumbnails' },
            ],
          },
        ],
      },
    });

    const discovery = await discoverAniFlowSourcesForEpisode({
      anilistId: 205909,
      malId: 58939,
      title: 'Sakamoto Days',
      season: 1,
      ep: 1,
      playFetcher: subOnlyPlay,
      manifestProbeFn: async () => ({
        ok: true,
        playable: true,
        tracks: [{ id: 'jpn', lang: 'jpn', name: 'Japanese', isDefault: true }],
      }),
    });

    assert.equal(discovery.ok, true);
    assert.equal(discovery.hasSub, true);
    assert.equal(discovery.hasDub, false, 'Sub-only title must NEVER advertise Dub');
    assert.equal(discovery.items.length, 1);
    assert.equal(discovery.items[0].category, 'sub');
    assert.equal(discovery.items[0].subtitles.length, 1, 'Thumbnail VTT must be filtered out');

    // Requesting Dub must NOT fall back to Sub
    const dubAttempt = await resolveAniFlowStream({
      anilistId: 205909,
      ep: 1,
      type: 'dub',
      discoveryFn: async () => discovery,
    });
    assert.equal(dubAttempt.ok, false);
    assert.equal(dubAttempt.unavailable, true);

    // Explicitly passing katana-sub with type="dub" must also be blocked
    const forcedMismatch = await resolveAniFlowStream({
      provider: 'aniflow:katana-sub',
      anilistId: 205909,
      ep: 1,
      type: 'dub',
      discoveryFn: async () => discovery,
    });
    assert.equal(forcedMismatch.ok, false);

    // Unplayable 502 HTML manifest on chosen server must return ok=false instead of serving broken stream
    const dead502Attempt = await resolveAniFlowStream({
      provider: 'aniflow:katana-sub',
      anilistId: 205909,
      ep: 1,
      type: 'sub',
      discoveryFn: async () => discovery,
      probeManifestFn: async () => ({
        ok: false,
        playable: false,
        status: 502,
        tracks: [],
        error: 'HTTP 502',
      }),
    });
    assert.equal(dead502Attempt.ok, false);
    assert.equal(dead502Attempt.unavailable, true);
  });

  it('2. Dub-only anime exposes Dub only and blocks silent Sub fallback', async () => {
    const dubOnlyPlay = async (alId: number, ep: number) => ({
      ok: true,
      status: 200,
      data: {
        anilistId: alId,
        title: 'Dub Exclusive Test',
        format: 'TV',
        season: 1,
        episode: ep,
        sources: [
          {
            id: 'flow-dub',
            serverName: 'Flow Dub',
            audio: 'dub',
            type: 'DUB',
            language: 'English Dub',
            m3u8: 'https://cdn.example.com/dub-only.m3u8',
            isHls: true,
          },
        ],
      },
    });

    const discovery = await discoverAniFlowSourcesForEpisode({
      anilistId: 999001,
      title: 'Dub Exclusive Test',
      season: 1,
      ep: 1,
      playFetcher: dubOnlyPlay,
    });

    assert.equal(discovery.ok, true);
    assert.equal(discovery.hasSub, false);
    assert.equal(discovery.hasDub, true);
    assert.equal(discovery.items[0].category, 'englishDub');

    const subAttempt = await resolveAniFlowStream({
      anilistId: 999001,
      ep: 1,
      type: 'sub',
      discoveryFn: async () => discovery,
    });
    assert.equal(subAttempt.ok, false);
    assert.equal(subAttempt.unavailable, true);
  });

  it('3. Sub + Dub anime classifies English Dub (including animex-yuri-dub) & regional Dubs accurately without misrouting to embed', async () => {
    const mixedPlay = async (alId: number, ep: number) => ({
      ok: true,
      status: 200,
      data: {
        anilistId: alId,
        malId: 5114,
        title: 'Fullmetal Alchemist: Brotherhood',
        format: 'TV',
        season: 1,
        episode: ep,
        sources: [
          {
            id: 'katana-sub',
            serverName: 'Katana Sub',
            audio: 'sub',
            type: 'SUB',
            language: 'Japanese',
            m3u8: 'https://cdn.example.com/fma-sub.m3u8',
            isHls: true,
          },
          {
            id: 'animex-yuri-dub',
            serverName: 'Yuri Dub',
            audio: 'dub',
            type: 'DUB',
            language: 'English Dub',
            m3u8: 'https://cdn.example.com/fma-eng.m3u8',
            isHls: true,
          },
          {
            id: 'buzz-hindi-dub',
            serverName: 'Buzz Hindi',
            audio: 'dub',
            type: 'DUB',
            language: 'Hindi',
            m3u8: 'https://cdn.example.com/fma-hin.m3u8',
            isHls: true,
          },
          {
            id: 'katana-raw',
            serverName: 'Katana RAW',
            audio: 'raw',
            type: 'RAW',
            m3u8: 'https://cdn.example.com/fma-raw.m3u8',
            isHls: true,
          },
        ],
      },
    });

    const discovery = await discoverAniFlowSourcesForEpisode({
      anilistId: 5114,
      malId: 5114,
      title: 'Fullmetal Alchemist: Brotherhood',
      season: 1,
      ep: 1,
      playFetcher: mixedPlay,
    });

    assert.equal(discovery.ok, true);
    assert.equal(discovery.hasSub, true);
    assert.equal(discovery.hasDub, true);
    assert.equal(discovery.hasRaw, true);

    const byId = Object.fromEntries(discovery.items.map((i) => [i.aniflowServerId, i]));
    assert.equal(byId['katana-sub'].category, 'sub');
    assert.equal(byId['animex-yuri-dub'].category, 'englishDub');
    assert.equal(byId['animex-yuri-dub'].lang, 'english');
    assert.equal(byId['buzz-hindi-dub'].category, 'hindiDub');
    assert.equal(byId['buzz-hindi-dub'].lang, 'hindi');
    assert.equal(byId['katana-raw'].category, 'raw');

    // UI classifier aligns with backend categories
    assert.equal(aniFlowInventoryCategory({ language: 'English Dub', type: 'DUB', audio: 'dub' }), 'dub');
    assert.equal(aniFlowInventoryCategory({ audio: 'raw', type: 'RAW' }), 'raw');
  });

  it('4. Multi-Audio verification requires >= 2 real M3U8 audio tracks; unverified "Multi" names and broken HTML responses are rejected', async () => {
    const validMultiItem = await classifyAndNormalizeAniFlowSource(
      {
        id: 'katana-multi',
        serverName: 'Katana Multi',
        audio: 'sub',
        type: 'SUB',
        m3u8: 'https://cdn.example.com/multi-6.m3u8',
        isHls: true,
      },
      {
        baseUrl: 'https://aniflow.anova.cc.cd',
        probeManifestFn: async () => ({
          ok: true,
          playable: true,
          tracks: [
            { id: 'jpn', lang: 'jpn', name: 'Japanese', isDefault: true },
            { id: 'eng', lang: 'eng', name: 'English', isDefault: false },
            { id: 'kan', lang: 'kan', name: 'Kannada', isDefault: false },
            { id: 'tel', lang: 'tel', name: 'Telugu', isDefault: false },
            { id: 'tam', lang: 'tam', name: 'Tamil', isDefault: false },
            { id: 'hin', lang: 'hin', name: 'Hindi', isDefault: false },
          ],
        }),
      }
    );

    assert.ok(validMultiItem);
    assert.equal(validMultiItem.category, 'multiAudio');
    assert.equal(validMultiItem.audioLanguagesVerified, true);
    assert.equal(validMultiItem.multilingual, true);
    assert.equal(validMultiItem.embeddedAudioTracks.length, 6);
    assert.deepEqual(validMultiItem.audioLanguages, ['japanese', 'english', 'kannada', 'telugu', 'tamil', 'hindi']);
    assert.ok(validMultiItem.streamUrl.startsWith('/api/anivault/proxy/hls?url='));

    // Fake "Multi" server with only 1 track in actual M3U8 must NOT be classified under multiAudio
    const fakeMultiSingleTrack = await classifyAndNormalizeAniFlowSource(
      {
        id: 'fake-multi',
        serverName: 'Super Multi-Audio Server',
        audio: 'dub',
        type: 'DUB',
        m3u8: 'https://cdn.example.com/single-only.m3u8',
        isHls: true,
      },
      {
        baseUrl: 'https://aniflow.anova.cc.cd',
        probeManifestFn: async () => ({
          ok: true,
          playable: true,
          tracks: [{ id: 'eng', lang: 'eng', name: 'English', isDefault: true }],
        }),
      }
    );
    assert.ok(fakeMultiSingleTrack);
    assert.notEqual(fakeMultiSingleTrack.category, 'multiAudio');
    assert.equal(fakeMultiSingleTrack.category, 'englishDub');
    assert.equal(fakeMultiSingleTrack.multilingual, false);

    // Non-playable HTML manifest must be dropped instead of crashing playback
    const htmlDeadManifest = await classifyAndNormalizeAniFlowSource(
      {
        id: 'dead-multi',
        serverName: 'Dead Multi',
        audio: 'dub',
        m3u8: 'https://cdn.example.com/error-page.m3u8',
        isHls: true,
      },
      {
        baseUrl: 'https://aniflow.anova.cc.cd',
        probeManifestFn: async () => ({
          ok: true,
          playable: false,
          tracks: [],
        }),
      }
    );
    assert.equal(htmlDeadManifest, null);
  });

  it('5. Enforces Season 0 vs Season 1+, Season 2+ AniList canonical ID matching, and TV vs Movie format isolation', async () => {
    // Season rules
    assert.equal(aniFlowSeasonMatches(0, 1), false, 'Season 0 must never accept Season 1');
    assert.equal(aniFlowSeasonMatches(1, 0), false, 'Season 1 must never accept Season 0');
    assert.equal(aniFlowSeasonMatches(2, null, { canonicalIdMatched: true }), true, 'Season 2+ omitted season allowed when AniList ID matched');
    assert.equal(aniFlowSeasonMatches(2, null, { canonicalIdMatched: false }), false);
    assert.equal(aniFlowSeasonMatches(2, 1, { canonicalIdMatched: true }), false, 'Explicit season mismatch always rejected');
    assert.equal(uiSeasonMatches(0, 1), false);
    assert.equal(uiSeasonMatches(2, null, { canonicalIdMatched: true }), true);

    // Format rules
    assert.equal(aniFlowFormatMatches('MOVIE', 'MOVIE'), true, 'Movie <-> Movie must be allowed');
    assert.equal(aniFlowFormatMatches('TV', 'MOVIE'), false, 'TV <-> Movie must be rejected');
    assert.equal(aniFlowFormatMatches('MOVIE', 'TV'), false, 'Movie <-> TV must be rejected');

    // TV request receiving a Movie payload -> 409 mismatch
    const tvExpectingGotMovie = await discoverAniFlowSourcesForEpisode({
      anilistId: 12345,
      title: 'Test Franchise',
      format: 'TV',
      season: 1,
      ep: 1,
      playFetcher: async () => ({
        ok: true,
        status: 200,
        data: {
          anilistId: 12345,
          title: 'Test Franchise Movie',
          format: 'MOVIE',
          episode: 1,
          sources: [{ id: 'katana-sub', audio: 'sub', m3u8: 'https://cdn.example.com/m.m3u8' }],
        },
      }),
    });
    assert.equal(tvExpectingGotMovie.ok, false);
    assert.equal(tvExpectingGotMovie.status, 409);

    // Movie request receiving a Movie payload -> Allowed!
    const movieGotMovie = await discoverAniFlowSourcesForEpisode({
      anilistId: 101922,
      title: 'Demon Slayer: Mugen Train',
      format: 'MOVIE',
      ep: 1,
      playFetcher: async () => ({
        ok: true,
        status: 200,
        data: {
          anilistId: 101922,
          title: 'Demon Slayer -Kimetsu no Yaiba- The Movie: Mugen Train',
          format: 'MOVIE',
          episode: 1,
          sources: [{ id: 'katana-sub', audio: 'sub', type: 'SUB', m3u8: 'https://cdn.example.com/mugen.m3u8', isHls: true }],
        },
      }),
    });
    assert.equal(movieGotMovie.ok, true);
    assert.equal(movieGotMovie.hasSub, true);
  });

  it('6. Missing episodes (404 / empty sources) and invalid/private SSRF URLs are rejected cleanly', async () => {
    const ep404 = await discoverAniFlowSourcesForEpisode({
      anilistId: 21,
      ep: 9999,
      playFetcher: async () => ({ ok: false, status: 404, data: null, error: 'AniFlow HTTP 404' }),
    });
    assert.equal(ep404.ok, false);
    assert.equal(ep404.items.length, 0);

    const ssrfBlocked = await classifyAndNormalizeAniFlowSource(
      {
        id: 'bad-ssrf',
        audio: 'sub',
        m3u8: 'http://127.0.0.1:8080/internal.m3u8',
      },
      { baseUrl: 'https://aniflow.anova.cc.cd' }
    );
    assert.equal(ssrfBlocked, null, 'Loopback/private network media URLs must be blocked');
  });

  it('7. Card availability index & rewriteHlsPlaylist strips duplicate #EXTM3U and switches default audio via preferLang', async () => {
    // Warm index via discovery for AniList 16498
    await discoverAniFlowSourcesForEpisode({
      anilistId: 16498,
      title: 'Attack on Titan',
      season: 1,
      ep: 1,
      playFetcher: async (alId, ep) => ({
        ok: true,
        status: 200,
        data: {
          anilistId: alId,
          title: 'Attack on Titan',
          format: 'TV',
          season: 1,
          episode: ep,
          sources: [
            { id: 'katana-sub', audio: 'sub', type: 'SUB', m3u8: 'https://cdn.example.com/aot-sub.m3u8', isHls: true },
            { id: 'flow-dub', audio: 'dub', type: 'DUB', language: 'English', m3u8: 'https://cdn.example.com/aot-dub.m3u8', isHls: true },
          ],
        },
      }),
    });

    const cached = getCachedAniFlowAvailabilityForAniList(16498);
    assert.ok(cached);
    assert.equal(cached.hasSub, true);
    assert.equal(cached.hasDub, true);

    const inputCards: Array<Record<string, any>> = [
      { id: '16498', anilistId: 16498, title: 'Attack on Titan', subAvailable: true, dubAvailable: false },
    ];
    const [enriched] = enrichCardsWithAniFlowAvailability(inputCards);
    assert.equal(enriched.subAvailable, true);
    assert.equal(enriched.dubAvailable, true);
    assert.equal(enriched.language, 'SUB / DUB');

    // Duplicate #EXTM3U stripping & preferLang rewriting
    const fakeReq: any = {
      protocol: 'http',
      headers: { host: '127.0.0.1:3000' },
      get: (h: string) => (h.toLowerCase() === 'host' ? '127.0.0.1:3000' : ''),
    };
    const duplicateManifest = [
      '#EXTM3U',
      '#EXTM3U',
      '#EXT-X-VERSION:4',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Japanese",LANGUAGE="jpn",DEFAULT=YES,AUTOSELECT=YES,URI="jpn.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Hindi",LANGUAGE="hin",DEFAULT=NO,AUTOSELECT=YES,URI="hin.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=1200000,AUDIO="aud"',
      'video.m3u8',
    ].join('\n');

    const rewritten = rewriteHlsPlaylist(
      fakeReq,
      duplicateManifest,
      'https://cdn.example.com/master.m3u8',
      'https://aniflow.anova.cc.cd/',
      'hindi'
    );
    const extm3uCount = (rewritten.match(/#EXTM3U/g) || []).length;
    assert.equal(extm3uCount, 1, 'Duplicate #EXTM3U headers must be stripped to exactly 1');
    assert.ok(rewritten.includes('NAME="Hindi",LANGUAGE="hin",DEFAULT=YES'));
    assert.ok(rewritten.includes('NAME="Japanese",LANGUAGE="jpn",DEFAULT=NO'));
    assert.ok(rewritten.includes('/api/anivault/proxy/hls?url='));
  });
});
