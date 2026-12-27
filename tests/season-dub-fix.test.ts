import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deriveCanonicalSeasonNumber,
  extractSeasonFromTitle,
  isCrossoverOrSpinoffNoiseTitle,
  isSeparateMainlineAnimeSeries,
  sharesAnimeFranchiseAffinity,
} from '../server/core/canonicalIdentity';
import {
  extractRenimeBucketsFromInfoEpisodesList,
  getRenimeEpisodeSources,
  matchEpisodeAcrossSeasonBuckets,
  normalizeRenimeLanguage,
  parseDeclaredRenimeSeasonInfo,
} from '../server/renimeClient';
import {
  aniVaultGetCategorizedServers,
  reconcileSingleSeasonHubEpisodeCount,
  rankCategorizedServerItems,
} from '../server/anivaultClient';
import { shouldHoldPlaybackErrorState } from '../src/lib/watchServerSelection';
import { aniFlowAudioIdentity, aniFlowInventoryCategory, aniFlowSeasonMatches } from '../src/lib/multiServerEligibility';
import { discoverAniFlowSourcesForEpisode } from '../server/providers/adapters/aniflowAdapter';
import {
  detectLanguageAndCategory,
  default as animeProvider,
} from '../src/services/animeProvider.js';
import {
  buildValidSeasonList,
  deriveClientSeasonNumber,
  selectServerForAudioAndCategory,
  multiAudioServerSupportsLang,
  getProviderAwareServerDedupeKey,
  mergeProviderCompletionState,
} from '../src/lib/seasonDubHelper';
import { api, apiCache, normalizeAndCleanEpisodes } from '../src/lib/api';

function jsonResponse(body: any, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeBucket(season: number, episodes: Array<{ id: string; episode: number; title?: string }>) {
  const nums = episodes.map((e) => e.episode);
  return {
    season,
    episodes,
    minEp: nums.length > 0 ? Math.min(...nums) : 0,
    maxEp: nums.length > 0 ? Math.max(...nums) : 0,
    count: episodes.length,
  };
}

describe('AnOvA Permanent Season-wise & Episode-wise Dub/Server Fix Suite', () => {
  it('consumes progressive categorized-server NDJSON while retaining the final compatible payload', async () => {
    const originalFetch = globalThis.fetch;
    const partials: any[] = [];
    let requestedUrl = '';
    globalThis.fetch = (async (input) => {
      requestedUrl = String(input);
      return new Response([
        JSON.stringify({ type: 'partial', payload: { success: true, partial: true, episode: 2, categories: { sub: [{ id: 'early-sub' }] } } }),
        JSON.stringify({ type: 'complete', payload: { success: true, partial: false, episode: 2, categories: { sub: [{ id: 'early-sub' }, { id: 'final-sub' }] } } }),
      ].join('\n') + '\n', { headers: { 'Content-Type': 'application/x-ndjson' } });
    }) as typeof fetch;

    try {
      const result = await api.getAniVaultCategorizedServers(
        'Progressive Test', 2, 'sub', { id: '154587' }, { progressive: true, onPartial: (payload) => partials.push(payload) }
      );
      assert.match(requestedUrl, /progressive=1/);
      assert.equal(partials.length, 1);
      assert.equal(partials[0].categories.sub[0].id, 'early-sub');
      assert.equal(result.categories.sub.length, 2);
      assert.equal(result.partial, false);

      globalThis.fetch = (async () => new Response(
        JSON.stringify({ success: true, episode: 2, categories: { sub: [{ id: 'legacy-json' }] } }),
        { headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
      const legacyProxyResult = await api.getAniVaultCategorizedServers(
        'Progressive Test', 2, 'sub', { id: '154587' }, { progressive: true }
      );
      assert.equal(legacyProxyResult.categories.sub[0].id, 'legacy-json');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('keeps AniFlow generic Dub language unknown and classifies only explicit language metadata', () => {
    assert.deepEqual(aniFlowAudioIdentity({ audio: 'dub' }), { category: 'embed', lang: 'unknown' });
    assert.deepEqual(
      aniFlowAudioIdentity({ audio: 'dub', audioTracks: [{ lang: 'hi', label: 'Hindi' }] }),
      { category: 'hindiDub', lang: 'hindi' }
    );
    assert.deepEqual(
      aniFlowAudioIdentity({ audio: 'dub', audioTracks: [{ language: 'English' }] }),
      { category: 'englishDub', lang: 'english' }
    );
    assert.equal(
      aniFlowInventoryCategory({ audio: 'multi', audioTracks: [{ lang: 'ja' }, { lang: 'en' }] }),
      'embed',
      'AniFlow multi-track sources stay Embed until Watch verifies actual switching'
    );
    assert.equal(
      aniFlowInventoryCategory({
        audio: 'multi',
        audioTracks: [{ lang: 'ja' }, { lang: 'en' }],
        audioLanguages: ['japanese', 'english'],
        audioLanguagesVerified: true,
      }),
      'multiAudio',
      'Only manifest-verified distinct audio languages qualify as Multi Audio'
    );
    // Preserve the original Sub/Dub/Raw inventory classification coverage.
    assert.equal(aniFlowInventoryCategory({ id: 'katana-sub', type: 'SUB', audio: 'sub' }), 'sub');
    assert.equal(aniFlowInventoryCategory({ id: 'katana-dub', type: 'DUB', audio: 'dub' }), 'dub');
    assert.equal(aniFlowInventoryCategory({ id: 'animex-yuri-sub', type: 'SUB', language: 'Japanese', serverName: 'Yuri (Sub)' }), 'sub');
    assert.equal(aniFlowInventoryCategory({ id: 'buzz-dub', serverName: 'Buzz (English Dub)', type: 'DUB', audio: 'dub' }), 'dub');
    assert.equal(aniFlowInventoryCategory({ id: 'raw-srv', type: 'RAW', audio: 'raw' }), 'raw');

    assert.equal(aniFlowSeasonMatches(1, undefined), true);
    assert.equal(aniFlowSeasonMatches(2, undefined), false);
    assert.equal(aniFlowSeasonMatches(2, undefined, { canonicalIdMatched: true }), true);
    assert.equal(aniFlowSeasonMatches(2, 2), true);
    assert.equal(aniFlowSeasonMatches(2, 1), false);
    assert.equal(aniFlowSeasonMatches(0, 1), false);
  });

  it('uses AniFlow manifest verification before exposing multi-audio metadata', async () => {
    const discovery = await discoverAniFlowSourcesForEpisode({
      anilistId: 145064,
      malId: 40748,
      title: 'Verified Test Series',
      format: 'TV',
      season: 2,
      ep: 3,
      playFetcher: async () => ({
        ok: true,
        status: 200,
        data: {
          anilistId: 145064,
          malId: 40748,
          title: 'Verified Test Series',
          format: 'TV',
          episode: 3,
          sources: [{ id: 'verified-hls', m3u8: 'https://cdn.example/verified.m3u8', audio: 'multi' }],
        },
      }),
      manifestProbeFn: async () => ({
        ok: true,
        playable: true,
        status: 200,
        tracks: [
          { lang: 'japanese', name: 'Japanese', isDefault: true },
          { lang: 'english', name: 'English', isDefault: false },
        ] as any,
      }),
    });

    assert.equal(discovery.ok, true);
    assert.equal(discovery.items[0]?.category, 'multiAudio');
    assert.equal(discovery.items[0]?.audioLanguagesVerified, true);
    assert.deepEqual(discovery.items[0]?.audioLanguages, ['japanese', 'english']);
  });

  it('1. Single-season anime resolves Season 1 cleanly without false season bumps', () => {
    const serverSeason = deriveCanonicalSeasonNumber({
      titles: ['Solo Leveling', 'Ore dake Level Up na Ken'],
      relations: [
        { id: 176496, relationType: 'SEQUEL', format: 'TV', title: 'Solo Leveling Season 2', seasonYear: 2025 },
      ],
      currentYear: 2024,
      currentFormat: 'TV',
    });
    assert.equal(serverSeason, 1);

    const clientSeason = deriveClientSeasonNumber({
      titles: ['Solo Leveling'],
      seasons: [
        { id: '151807', isCurrentViewing: true, format: 'TV' },
        { id: '176496', relationType: 'SEQUEL', format: 'TV' },
      ],
      currentId: '151807',
      currentAnilistId: 151807,
      currentFormat: 'TV',
    });
    assert.equal(clientSeason, 1);

    const matched = matchEpisodeAcrossSeasonBuckets(
      [
        makeBucket(1, [
          { episode: 1, id: 'sl-s1-ep1' },
          { episode: 2, id: 'sl-s1-ep2' },
        ]),
      ],
      2,
      false,
      { requestedSeason: 1, declaredMaxSeasons: 1 }
    );
    assert.equal(matched?.epObj?.id, 'sl-s1-ep2');
    assert.equal(matched?.matchedSeason, 1);
  });

  it('2. Two-season anime (explicit & arc-subtitled Season 2 without "Season 2" in title) resolves Season 2 and blocks Season 1 leakage', () => {
    // Explicit Season 2
    assert.equal(extractSeasonFromTitle('Jujutsu Kaisen Season 2'), 2);

    // Arc-subtitled Season 2 without "Season 2" in title (relies on TV PREQUEL relations)
    const arcSeason = deriveCanonicalSeasonNumber({
      titles: ['Jujutsu Kaisen: Shibuya Incident', 'Jujutsu Kaisen: Kaigyoku Gyokusetsu'],
      relations: [
        { id: 113415, relationType: 'PREQUEL', format: 'TV', title: 'Jujutsu Kaisen', seasonYear: 2020, episodes: 24 },
        { id: 131573, relationType: 'SIDE_STORY', format: 'MOVIE', title: 'Jujutsu Kaisen 0', seasonYear: 2021 },
      ],
      currentYear: 2023,
      currentFormat: 'TV',
    });
    assert.equal(arcSeason, 2);

    const clientArcSeason = deriveClientSeasonNumber({
      titles: ['Jujutsu Kaisen: Shibuya Incident'],
      seasons: [
        { id: '113415', relationType: 'PREQUEL', format: 'TV' },
        { id: '145064', isCurrentViewing: true, format: 'TV' },
        { id: '131573', relationType: 'SIDE_STORY', format: 'MOVIE' },
      ],
      currentId: '145064',
      currentAnilistId: 145064,
      currentFormat: 'TV',
    });
    assert.equal(clientArcSeason, 2);

    // Multi-season ReNime hub must NOT fall back to Season 1 Ep 1..N when Season 2 is missing Episode 5
    const multiHubBuckets = [
      makeBucket(
        1,
        Array.from({ length: 24 }, (_, idx) => ({ episode: idx + 1, id: `jjk-s1-e${idx + 1}` }))
      ),
      makeBucket(2, [
        { episode: 1, id: 'jjk-s2-e1' },
        { episode: 2, id: 'jjk-s2-e2' },
      ]),
    ];
    const s2Ep2 = matchEpisodeAcrossSeasonBuckets(multiHubBuckets, 2, false, {
      requestedSeason: 2,
      declaredMaxSeasons: 2,
    });
    assert.equal(s2Ep2?.epObj?.id, 'jjk-s2-e2');
    assert.equal(s2Ep2?.matchedSeason, 2);

    const s2Ep5Missing = matchEpisodeAcrossSeasonBuckets(multiHubBuckets, 5, false, {
      requestedSeason: 2,
      declaredMaxSeasons: 2,
    });
    assert.equal(s2Ep5Missing, null);
  });

  it('3. Multi-part anime resolves Part 2 cour offset & cumulative episode numbering accurately', () => {
    const part2Season = deriveCanonicalSeasonNumber({
      titles: ['Spy x Family Season 1 Part 2'],
      relations: [
        { id: 140960, relationType: 'PREQUEL', format: 'TV', title: 'Spy x Family', seasonYear: 2022, episodes: 12 },
      ],
      currentYear: 2022,
      currentFormat: 'TV',
    });
    assert.equal(part2Season, 2);

    // When a provider combines Part 1 (12 eps) + Part 2 into Season 1 eps 13..25, ep=1 with prequelEpisodes=12 maps to #13
    const continuousMatch = matchEpisodeAcrossSeasonBuckets(
      [
        makeBucket(
          1,
          Array.from({ length: 25 }, (_, i) => ({ episode: i + 1, id: `sxf-e${i + 1}` }))
        ),
      ],
      1,
      false,
      { requestedSeason: 2, declaredMaxSeasons: 1, prequelEpisodes: 12 }
    );
    assert.equal(continuousMatch?.epObj?.id, 'sxf-e13');
  });

  it('4 & 5. Preserves Hindi Dub across Season 1 & Season 2 (including Multi-Audio) and cleanly handles partial-season Hindi', () => {
    // Season 1: dedicated Hindi Dub server
    const s1Selection = selectServerForAudioAndCategory({
      categories: {
        sub: [{ id: 'sub-1', name: 'HD-1', category: 'sub', lang: 'japanese', type: 'sub' }],
        englishDub: [{ id: 'eng-1', name: 'HD-1', category: 'englishDub', lang: 'english', type: 'dub' }],
        hindiDub: [{ id: 'hin-1', name: 'DesiDub HD', category: 'hindiDub', lang: 'hindi', type: 'dub' }],
      },
      audio: 'dub',
      targetCategory: 'hindiDub',
    });
    assert.equal(s1Selection.chosen?.id, 'hin-1');
    assert.equal(s1Selection.matchedCategory, 'hindiDub');
    assert.equal(s1Selection.preferredLangOverride, 'hindi');
    assert.equal(s1Selection.usedAlternateDub, false);

    // Season 2: Hindi Dub is supplied inside a Multi-Audio HLS card rather than dedicated hindiDub bucket
    const multiSrv = {
      id: 'av-multi-s2',
      name: 'Multi-Audio Stream',
      category: 'multiAudio',
      lang: 'multi',
      type: 'dub',
      isMultiAudio: true,
      audioLanguages: ['hindi', 'english', 'japanese'],
    };
    assert.equal(multiAudioServerSupportsLang(multiSrv, 'hindi'), true);
    const s2MultiSelection = selectServerForAudioAndCategory({
      categories: {
        sub: [{ id: 'sub-s2', name: 'HD-1', category: 'sub', lang: 'japanese', type: 'sub' }],
        englishDub: [{ id: 'eng-s2', name: 'HD-1', category: 'englishDub', lang: 'english', type: 'dub' }],
        multiAudio: [multiSrv],
      },
      audio: 'dub',
      targetCategory: 'hindiDub',
    });
    assert.equal(s2MultiSelection.chosen?.id, 'av-multi-s2');
    assert.equal(s2MultiSelection.matchedCategory, 'multiAudio');
    assert.equal(s2MultiSelection.preferredLangOverride, 'hindi');
    assert.equal(s2MultiSelection.usedAlternateDub, false);

    // Season 2 (partial dub anime): Hindi absent, only Japanese Sub exists -> triggers clean Sub fallback instead of NO_DUB_AVAILABLE trap
    const s2SubOnly = selectServerForAudioAndCategory({
      categories: {
        sub: [{ id: 'sub-only-1', name: 'Vidstreaming', category: 'sub', lang: 'japanese', type: 'sub' }],
      },
      audio: 'dub',
      targetCategory: 'hindiDub',
    });
    assert.equal(s2SubOnly.chosen, null);
    assert.equal(s2SubOnly.shouldFallbackToSub, true);
    assert.equal(s2SubOnly.subPool[0]?.id, 'sub-only-1');
  });

  it('6. Accurate language detection for Bangla, English, Tamil, Telugu without mislabeling subtitles or Japanese audio', () => {
    const banglaDet = detectLanguageAndCategory(
      { name: 'Bangla Dub HD', lang: 'bangla', type: 'dub', playbackType: 'hls' },
      '',
      'dub'
    );
    assert.equal(banglaDet.lang, 'bengali');
    assert.equal(banglaDet.langCategory, 'bengaliDub');

    const tamilDet = detectLanguageAndCategory(
      { name: 'Tamil Server 1', audioLabel: 'Tamil', playbackType: 'hls' },
      'tamilDub',
      'dub'
    );
    assert.equal(tamilDet.lang, 'tamil');
    assert.equal(tamilDet.langCategory, 'tamilDub');

    const teluguDet = detectLanguageAndCategory(
      { name: 'Telugu Official', lang: 'telugu', playbackType: 'hls' },
      '',
      'dub'
    );
    assert.equal(teluguDet.lang, 'telugu');
    assert.equal(teluguDet.langCategory, 'teluguDub');

    // Japanese audio & subtitle hint must NEVER be classified as Hindi Dub
    const jpSubDet = detectLanguageAndCategory(
      { name: 'HD-1 (Japanese)', lang: 'japanese', type: 'sub', category: 'sub', playbackType: 'hls' },
      'sub',
      'sub'
    );
    assert.equal(jpSubDet.lang, 'japanese');
    assert.equal(jpSubDet.category, 'sub');

    const renimeJp = normalizeRenimeLanguage({ audioLanguage: 'Japanese', audioLabel: 'Japanese Sub', name: 'Animesalt' });
    assert.equal(renimeJp.lang, 'japanese');
    assert.equal(renimeJp.category, 'sub');

    const renimeBangla = normalizeRenimeLanguage({ language: 'Bangla', name: 'Bangla HD' });
    assert.equal(renimeBangla.lang, 'bengali');
    assert.equal(renimeBangla.category, 'bengaliDub');
  });

  it('7. Multi-provider aggregation merges AniVault, Anivexa, ReNime, and Zanix independently across seasons even if one fails', async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async (input: any) => {
        const url = String(input);

        // AniVault (api.anova.cc.cd): fails on Season 2 / returns S1 metadata
        if (url.startsWith('https://api.anova.cc.cd/api/anime/991001')) {
          return jsonResponse({ title: 'Mock Show', mal_id: 50001 });
        }
        if (url.startsWith('https://api.anova.cc.cd/api/anime/991002')) {
          return jsonResponse({ error: 'Upstream AniVault S2 timeout' }, 504);
        }
        if (url.startsWith('https://api.anova.cc.cd/api/episodes')) {
          return jsonResponse({ episodes: [] });
        }

        // Anivexa (api2.anova.cc.cd)
        if (url.startsWith('https://api2.anova.cc.cd/map/991001')) {
          return jsonResponse({
            id: 991001,
            malId: 50001,
            title: 'Mock Show',
            englishTitle: 'Mock Show',
            format: 'TV',
            relations: [],
          });
        }
        if (url.startsWith('https://api2.anova.cc.cd/map/991002')) {
          return jsonResponse({
            id: 991002,
            malId: 50002,
            title: 'Mock Show: Eclipse Arc',
            englishTitle: 'Mock Show: Eclipse Arc',
            format: 'TV',
            relations: [
              { id: 991001, relationType: 'PREQUEL', format: 'TV', title: 'Mock Show', seasonYear: 2023, episodes: 12 },
            ],
          });
        }
        if (url.startsWith('https://api2.anova.cc.cd/episodes/reanime/animesalt/991001')) {
          return jsonResponse({
            mappings: { id: 991001, malId: 50001, title: 'Mock Show', format: 'TV' },
            reanime: {
              meta: { anilistId: 991001, malId: 50001, title: 'Mock Show', format: 'TV' },
              episodes: {
                sub: [{ number: 1, id: '/watch/reanime/sub/991001/1' }],
                hindi: [{ number: 1, id: '/watch/reanime/hindi/991001/1' }],
              },
            },
          });
        }
        if (url.startsWith('https://api2.anova.cc.cd/episodes/reanime/animesalt/991002')) {
          return jsonResponse({
            mappings: { id: 991002, malId: 50002, title: 'Mock Show: Eclipse Arc', format: 'TV' },
            reanime: {
              meta: { anilistId: 991002, malId: 50002, title: 'Mock Show: Eclipse Arc', format: 'TV' },
              episodes: {
                sub: [{ number: 1, id: '/watch/reanime/sub/991002/1' }],
                dub: [{ number: 1, id: '/watch/reanime/dub/991002/1' }],
              },
            },
          });
        }
        if (url.startsWith('https://api2.anova.cc.cd/episodes/')) {
          return jsonResponse({});
        }
        if (url.includes('api2.anova.cc.cd/watch/reanime/sub/991001/1')) {
          return jsonResponse({
            anilistId: 991001,
            episode: 1,
            title: 'Mock Show',
            streams: [{ name: 'Anivexa Sub S1', url: 'https://cdn.example/s1-sub.m3u8', playbackType: 'hls', language: 'japanese' }],
          });
        }
        if (url.includes('api2.anova.cc.cd/watch/reanime/hindi/991001/1')) {
          return jsonResponse({
            anilistId: 991001,
            episode: 1,
            title: 'Mock Show',
            streams: [{ name: 'Anivexa Hindi S1', url: 'https://cdn.example/s1-hi.m3u8', playbackType: 'hls', language: 'hindi' }],
          });
        }
        if (url.includes('api2.anova.cc.cd/watch/reanime/sub/991002/1')) {
          return jsonResponse({
            anilistId: 991002,
            episode: 1,
            title: 'Mock Show: Eclipse Arc',
            streams: [{ name: 'Anivexa Sub S2', url: 'https://cdn.example/s2-sub.m3u8', playbackType: 'hls', language: 'japanese' }],
          });
        }
        if (url.includes('api2.anova.cc.cd/watch/reanime/dub/991002/1')) {
          return jsonResponse({
            anilistId: 991002,
            episode: 1,
            title: 'Mock Show: Eclipse Arc',
            streams: [{ name: 'Anivexa Eng S2', url: 'https://cdn.example/s2-en.m3u8', playbackType: 'hls', language: 'english' }],
          });
        }

        // ReNime (api3.anova.cc.cd): single hub containing Season 1 AND Season 2 with Hindi in S2
        if (url.includes('api3.anova.cc.cd/api/health')) {
          return jsonResponse({ success: true, status: 'ok' });
        }
        if (url.includes('api3.anova.cc.cd/api/providers')) {
          return jsonResponse({ providers: ['animesalt', 'watchanimeworld', 'tooniboy'] });
        }
        if (url.includes('api3.anova.cc.cd/api/search')) {
          return jsonResponse({
            success: true,
            data: { items: [{ id: 'mock-show-hub', title: 'Mock Show', type: 'TV' }] },
          });
        }
        if (url.includes('api3.anova.cc.cd/api/info/mock-show-hub')) {
          return jsonResponse({
            success: true,
            data: { id: 'mock-show-hub', title: 'Mock Show', seasons: 2 },
          });
        }
        if (url.includes('api3.anova.cc.cd/api/episodes/mock-show-hub/1')) {
          return jsonResponse({
            success: true,
            data: {
              episodes: [
                { episode: 1, id: 'rn-s1-e1', title: 'Episode 1' },
                { episode: 2, id: 'rn-s1-e2', title: 'Episode 2' },
              ],
            },
          });
        }
        if (url.includes('api3.anova.cc.cd/api/episodes/mock-show-hub/2')) {
          return jsonResponse({
            success: true,
            data: {
              episodes: [{ episode: 1, id: 'rn-s2-e1', title: 'Episode 1' }],
            },
          });
        }
        if (url.includes('api3.anova.cc.cd/api/embed/rn-s1-e1')) {
          return jsonResponse({
            success: true,
            data: {
              servers: [
                { name: 'ReNime Hindi S1', server: 'Cloud', playbackType: 'hls', language: 'hindi', url: 'https://cdn.example/rn-s1-hi.m3u8' },
              ],
            },
          });
        }
        if (url.includes('api3.anova.cc.cd/api/embed/rn-s2-e1')) {
          return jsonResponse({
            success: true,
            data: {
              servers: [
                { name: 'ReNime Hindi S2', server: 'Cloud', playbackType: 'hls', language: 'hindi', url: 'https://cdn.example/rn-s2-hi.m3u8' },
              ],
            },
          });
        }

        // Zanix (api4.anova.cc.cd): empty/unavailable in this mock
        if (url.includes('api4.anova.cc.cd')) {
          return jsonResponse({ data: { animes: [] } });
        }

        return jsonResponse({ success: false, data: null }, 404);
      }) as any;

      const progressiveDeltas: any[] = [];
      const s1 = await aniVaultGetCategorizedServers({
        id: '991001',
        anilistId: 991001,
        malId: 50001,
        title: 'Mock Show',
        ep: 1,
        season: 1,
        type: 'dub',
        onProgress: (delta) => progressiveDeltas.push(delta),
      });
      assert.ok(
        progressiveDeltas.some((delta) => delta.provider === 'anivexa' || delta.provider === 'renime' || delta.provider === 'zanix'),
        'Normalized provider deltas should be emitted before the aggregate promise resolves'
      );
      assert.equal(s1.seasonNumber, 1);
      assert.equal(s1.hasHindiDub, true);
      assert.ok(s1.categories.hindiDub.some((x: any) => /S1|Hindi/i.test(String(x.name || ''))));

      // Season 2 has NO "Season 2" in title ("Mock Show: Eclipse Arc"), AniVault fails (504), ReNime has S2 Hindi Dub
      const s2 = await aniVaultGetCategorizedServers({
        id: '991002',
        anilistId: 991002,
        malId: 50002,
        title: 'Mock Show: Eclipse Arc',
        ep: 1,
        type: 'dub',
      });
      assert.equal(s2.seasonNumber, 2);
      assert.equal(s2.hasHindiDub, true);
      assert.ok(
        s2.categories.hindiDub.some((x: any) => String(x.name || '').includes('Hindi S2')),
        'Season 2 must load ReNime S2 Hindi Dub even though AniVault failed and title lacks "Season 2"'
      );
      assert.equal(
        s2.categories.hindiDub.some((x: any) => String(x.name || '').includes('Hindi S1')),
        false,
        'Season 2 must NEVER leak Season 1 Hindi Dub sources'
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('8. Episode switching (Ep 1 -> Ep 2 -> Ep 3) keeps language preference, preserves sticky dub when missing on Ep 2, and merges providers safely', () => {
    // User starts Ep 1 in Hindi Dub
    const ep1 = selectServerForAudioAndCategory({
      categories: {
        sub: [{ id: 'ep1-sub', name: 'HD-1', category: 'sub', lang: 'japanese', type: 'sub' }],
        hindiDub: [{ id: 'ep1-hi', name: 'DesiDub', category: 'hindiDub', lang: 'hindi', type: 'dub' }],
      },
      audio: 'dub',
      targetCategory: 'hindiDub',
    });
    assert.equal(ep1.chosen?.id, 'ep1-hi');

    // User switches to Ep 2 where only English Dub + Sub exist: falls back to English Dub for playback without erasing sticky hindiDub target
    const ep2 = selectServerForAudioAndCategory({
      categories: {
        sub: [{ id: 'ep2-sub', name: 'HD-1', category: 'sub', lang: 'japanese', type: 'sub' }],
        englishDub: [{ id: 'ep2-en', name: 'HD-1 Eng', category: 'englishDub', lang: 'english', type: 'dub' }],
      },
      audio: 'dub',
      targetCategory: 'hindiDub',
    });
    assert.equal(ep2.chosen?.id, 'ep2-en');
    assert.equal(ep2.usedAlternateDub, true);

    // User switches to Ep 3 where Hindi Dub returns: sticky targetCategory='hindiDub' selects Ep 3 Hindi Dub automatically
    const ep3 = selectServerForAudioAndCategory({
      categories: {
        sub: [{ id: 'ep3-sub', name: 'HD-1', category: 'sub', lang: 'japanese', type: 'sub' }],
        englishDub: [{ id: 'ep3-en', name: 'HD-1 Eng', category: 'englishDub', lang: 'english', type: 'dub' }],
        hindiDub: [{ id: 'ep3-hi', name: 'DesiDub', category: 'hindiDub', lang: 'hindi', type: 'dub' }],
      },
      audio: 'dub',
      targetCategory: 'hindiDub',
    });
    assert.equal(ep3.chosen?.id, 'ep3-hi');
    assert.equal(ep3.usedAlternateDub, false);

    // Additive client merge preserves both providers cleanly without dropping regional dubs
    const mergedClient = animeProvider.mergeServerCategoriesAdditively(
      {
        categories: {
          sub: [{ id: 'a-sub', name: 'HD-1', provider: 'anivault', playbackType: 'hls', streamUrl: 'https://a/sub.m3u8', lang: 'japanese', type: 'sub', category: 'sub' }],
          hindiDub: [{ id: 'a-hi', name: 'DesiDub', provider: 'renime', playbackType: 'hls', streamUrl: 'https://a/hi.m3u8', lang: 'hindi', type: 'dub', category: 'hindiDub' }],
        },
        episodeDownloads: [],
      },
      {
        categories: {
          bengaliDub: [{ id: 'b-bn', name: 'Bangla', provider: 'anivexa:zoko', playbackType: 'hls', streamUrl: 'https://b/bn.m3u8', lang: 'bengali', type: 'dub', category: 'bengaliDub' }],
        },
        episodeDownloads: [],
      }
    );
    assert.equal(mergedClient.hasSub, true);
    assert.equal(mergedClient.hasHindiDub, true);
    assert.equal(mergedClient.hasBengaliDub, true);
    assert.ok(apiCache && typeof apiCache.get === 'function');
  });

  it('9. buildValidSeasonList constructs compact Season 1/2/3 tabs chronologically while excluding Movies, OVAs, and Side Stories', () => {
    const valid = buildValidSeasonList(
      {
        id: '101922',
        anilistId: 101922,
        malId: 38000,
        title: 'Demon Slayer: Kimetsu no Yaiba',
        format: 'TV',
        season_year: 2019,
        episodes: 26,
      },
      [
        { id: '145139', anilistId: 145139, title: 'Swordsmith Village Arc', format: 'TV', season_year: 2023, episodes: 11, relationType: 'SEQUEL' },
        { id: '112151', anilistId: 112151, title: 'Mugen Train Movie', format: 'MOVIE', season_year: 2020, relationType: 'SEQUEL' },
        { id: '142329', anilistId: 142329, title: 'Entertainment District Arc', format: 'TV', season_year: 2021, episodes: 11, relationType: 'SEQUEL' },
        { id: '129874', anilistId: 129874, title: 'Mugen Train TV', format: 'TV', season_year: 2021, episodes: 7, relationType: 'SEQUEL' },
        { id: '999001', anilistId: 999001, title: 'Kimetsu Gakuen Special', format: 'SPECIAL', season_year: 2021, relationType: 'SPIN_OFF' },
        { id: '999002', anilistId: 999002, title: 'Kimetsu Side Story', format: 'TV', season_year: 2022, relationType: 'SIDE_STORY' },
        { id: '61179', malId: 61179, title: 'Kimetsu no Yaiba x MLB', format: 'ONA', episodes: 1, relationType: 'PREQUEL', source: 'anivault-mal' },
        { id: '147463', anilistId: 147463, title: 'Jujutsu Kaisen PV', format: 'ONA', episodes: 3, relationType: 'SEQUEL' },
        { id: '56243', malId: 56243, title: 'Demon Slayer 2nd Season Recaps', format: 'TV', relationType: 'PREQUEL', source: 'anivault-mal' },
        { id: '199999', anilistId: 199999, title: 'Demon Slayer Future Season', format: 'TV', status: 'NOT_YET_RELEASED', relationType: 'SEQUEL' },
      ],
      '101922'
    );
    assert.equal(valid.length, 4);
    assert.deepEqual(
      valid.map((s) => s.label),
      ['Season 1', 'Season 2', 'Season 3', 'Season 4']
    );
    assert.deepEqual(
      valid.map((s) => s.targetId),
      ['101922', '129874', '142329', '145139']
    );

    // Single verified TV show returns 1 verified Season 1 selector; Movies return empty list
    const singleSeason = buildValidSeasonList(
      { id: '151807', anilistId: 151807, title: 'Solo Show', format: 'TV', season_year: 2024, episodes: 12 },
      [{ id: '151808', anilistId: 151808, title: 'Solo Movie', format: 'MOVIE', season_year: 2025, relationType: 'SEQUEL' }],
      '151807'
    );
    assert.equal(singleSeason.length, 1);
    assert.equal(singleSeason[0].label, 'Season 1');
    assert.equal(singleSeason[0].targetId, '151807');

    assert.deepEqual(
      buildValidSeasonList({ id: '999', title: 'Test Movie', format: 'MOVIE' }, [], '999'),
      []
    );
  });

  it('10. Cour-merged season matching disambiguates Demon Slayer Entertainment District 2x8 vs 3x1 via immediatePrequelEpisodes & expectedEpisodeTitle', () => {
    const buckets = [
      makeBucket(
        1,
        Array.from({ length: 26 }, (_, i) => ({ episode: i + 1, id: `ds-1x${i + 1}`, title: `S1 Ep ${i + 1}` }))
      ),
      makeBucket(2, [
        ...Array.from({ length: 7 }, (_, i) => ({ episode: i + 1, id: `ds-2x${i + 1}`, title: `Mugen Ep ${i + 1}` })),
        { episode: 8, id: 'ds-2x8', title: 'Sound Hashira Tengen Uzui' },
        { episode: 9, id: 'ds-2x9', title: 'Infiltrating the Entertainment District' },
      ]),
      makeBucket(3, [
        { episode: 1, id: 'ds-3x1', title: "Someone's Dream" },
      ]),
    ];

    const matched = matchEpisodeAcrossSeasonBuckets(buckets, 1, false, {
      requestedSeason: 3,
      declaredMaxSeasons: 3,
      prequelEpisodes: 33,
      immediatePrequelEpisodes: 7,
      expectedEpisodesCount: 11,
      expectedEpisodeTitle: 'Sound Hashira Tengen Uzui',
    });
    assert.equal(matched?.epObj?.id, 'ds-2x8');
    assert.equal(matched?.matchedSeason, 2);
    assert.equal(matched?.matchedRelativeEp, 8);
  });

  it('11. ReNime recovers regional Hindi/Bangla/Tamil dubs for movies where /api/episodes is [] via /api/embed/:slug', async () => {
    const originalFetch = globalThis.fetch;
    try {
      const playerBundle = Buffer.from(
        JSON.stringify([
          { language: 'Hindi', link: 'https://cdn.example/kasukabe-hindi.html' },
          { language: 'Bengali', link: 'https://cdn.example/kasukabe-bangla.html' },
          { language: 'Tamil', link: 'https://cdn.example/kasukabe-tamil.html' },
        ]),
        'utf-8'
      ).toString('base64');

      globalThis.fetch = (async (input: any) => {
        const url = String(input);
        if (url.includes('api3.anova.cc.cd/api/health')) {
          return jsonResponse({ success: true, status: 'ok' });
        }
        if (url.includes('api3.anova.cc.cd/api/search')) {
          return jsonResponse({
            success: true,
            data: { items: [{ id: 'shinchan-spicy-kasukabe', title: 'Crayon Shin-chan: The Spicy Kasukabe Dancers', type: 'movie' }] },
          });
        }
        if (url.includes('api3.anova.cc.cd/api/info/shinchan-spicy-kasukabe')) {
          return jsonResponse({
            success: true,
            data: { id: 'shinchan-spicy-kasukabe', title: 'Crayon Shin-chan: The Spicy Kasukabe Dancers', type: 'movie' },
          });
        }
        if (url.includes('api3.anova.cc.cd/api/episodes/shinchan-spicy-kasukabe/')) {
          return jsonResponse({ success: true, data: { episodes: [] } });
        }
        if (url.includes('api3.anova.cc.cd/api/embed/shinchan-spicy-kasukabe')) {
          return jsonResponse({
            success: true,
            data: {
              servers: [
                {
                  name: 'AnimeSalt Multi',
                  playbackType: 'iframe',
                  url: `https://as-cdn21.top/player.php?data=${encodeURIComponent(playerBundle)}`,
                },
              ],
            },
          });
        }
        return jsonResponse({ success: false, data: null }, 404);
      }) as any;

      const res = await getRenimeEpisodeSources({
        anilistId: 889901,
        title: 'Crayon Shin-chan: The Spicy Kasukabe Dancers',
        ep: 1,
        season: 1,
        isMovie: true,
      });

      assert.equal(res.connected, true);
      assert.ok(res.items.some((s) => s.lang === 'hindi' && s.category === 'hindiDub'));
      assert.ok(res.items.some((s) => s.lang === 'bengali' && s.category === 'bengaliDub'));
      assert.ok(res.items.some((s) => s.lang === 'tamil' && s.category === 'tamilDub'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('12. selectServerForAudioAndCategory never treats untyped generic embeds as Dub fallback', () => {
    const res = selectServerForAudioAndCategory({
      categories: {
        sub: [{ id: 'sub-1', name: 'HD-1', category: 'sub', lang: 'japanese', type: 'sub' }],
        embed: [{ id: 'gen-embed', name: 'Generic Embed', category: 'embed', lang: '', type: undefined }],
      },
      audio: 'dub',
      targetCategory: 'hindiDub',
    });
    assert.equal(res.chosen, null);
    assert.equal(res.pool.length, 0);
    assert.equal(res.shouldFallbackToSub, true);
  });

  it('13. Provider-aware deduplication keeps distinct providers with same URL & audio language while removing same-provider duplicates', () => {
    const anivexaHindi = {
      id: 'anivexa-animesalt-dub-hindi-5',
      name: 'Abyss (Hindi)',
      provider: 'anivexa:animesalt:dub:1:hindi:5',
      lang: 'hindi',
      playbackType: 'iframe',
      embedUrl: 'https://player.abyssplayer.com/S8ZofkQ9_',
    };
    const renimeHindiA = {
      id: 'renime-animesalt-embed-hindi-1-0',
      name: 'AnimeSalt Hindi',
      provider: 'renime:animesalt:embed:hindi',
      lang: 'hindi',
      playbackType: 'iframe',
      embedUrl: 'https://player.abyssplayer.com/S8ZofkQ9_',
    };
    const renimeHindiDup = {
      id: 'renime-animesalt-embed-hindi-2',
      name: 'Abyss Hindi (AnimeSalt)',
      provider: 'renime:animesalt:embed:hindi',
      lang: 'hindi',
      playbackType: 'iframe',
      embedUrl: 'https://player.abyssplayer.com/S8ZofkQ9_',
    };

    const keyAnivexa = getProviderAwareServerDedupeKey(anivexaHindi);
    const keyRenimeA = getProviderAwareServerDedupeKey(renimeHindiA);
    const keyRenimeDup = getProviderAwareServerDedupeKey(renimeHindiDup);

    assert.notEqual(keyAnivexa, keyRenimeA, 'Distinct providers with same URL & lang must NOT collide');
    assert.equal(keyRenimeA, keyRenimeDup, 'Same-provider exact URL/lang duplicates MUST deduplicate');
  });

  it('14. Partial provider completion merge never clobbers partial: true during backup or incomplete retry', () => {
    const primaryPartial = {
      partial: true,
      incompleteProviders: ['desidub', 'renime'],
      providerStatus: {
        anivault: { status: 'ok', count: 10 },
        desidub: { status: 'partial', count: 0 },
        renime: { status: 'timeout', count: 0 },
      },
      categories: {
        sub: [{ id: 's1', name: 'HD-1', provider: 'megaplay', playbackType: 'hls', lang: 'japanese', streamUrl: 'https://a/1.m3u8' }],
      },
    };
    const anivexaBackup = {
      partial: false,
      isSingleAdapterBackup: true,
      adapterId: 'anivexa',
      categories: {
        englishDub: [{ id: 'e1', name: 'Anivexa Eng', provider: 'anivexa:reanime', playbackType: 'hls', lang: 'english', streamUrl: 'https://b/1.m3u8' }],
      },
    };

    const afterBackup = animeProvider.mergeServerCategoriesAdditively(primaryPartial, anivexaBackup);
    assert.equal(afterBackup.partial, true);
    assert.deepEqual(afterBackup.incompleteProviders.sort(), ['desidub', 'renime']);

    const retryStillPartial = mergeProviderCompletionState(afterBackup, {
      partial: true,
      incompleteProviders: ['desidub'],
      providerStatus: {
        anivault: { status: 'ok', count: 10 },
        renime: { status: 'ok', count: 5 },
        desidub: { status: 'partial', count: 0 },
      },
    });
    assert.equal(retryStillPartial.partial, true);
    assert.deepEqual(retryStillPartial.incompleteProviders, ['desidub']);

    const retryComplete = mergeProviderCompletionState(retryStillPartial, {
      partial: false,
      incompleteProviders: [],
      providerStatus: {
        anivault: { status: 'ok', count: 10 },
        renime: { status: 'ok', count: 5 },
        desidub: { status: 'ok', count: 2 },
      },
    });
    assert.equal(retryComplete.partial, false);
    assert.deepEqual(retryComplete.incompleteProviders, []);
  });

  it('15. Isolates Naruto / Naruto Shippuden / Boruto and rejects unrelated crossover/collab junk from season lists', () => {
    assert.equal(isSeparateMainlineAnimeSeries(['Naruto'], ['Naruto: Shippuden']), true);
    assert.equal(isSeparateMainlineAnimeSeries(['Naruto: Shippuden'], ['Boruto: Naruto Next Generations']), true);
    assert.equal(isSeparateMainlineAnimeSeries(['Naruto'], ['Boruto: Naruto Next Generations']), true);
    assert.equal(isSeparateMainlineAnimeSeries(['Attack on Titan'], ['Attack on Titan Season 2']), false);
    assert.equal(sharesAnimeFranchiseAffinity(['One Piece'], ['Dragon Ball GT']), false);
    assert.equal(sharesAnimeFranchiseAffinity(['Attack on Titan'], ['Runway de Waratte']), false);
    assert.equal(isCrossoverOrSpinoffNoiseTitle('Animegatari × Shingeki no Kyojin Collab Eizou'), true);

    const shippudenSeasons = buildValidSeasonList(
      { id: '1735', anilistId: 1735, title: 'Naruto: Shippuden', format: 'TV', episodes: 500, season_year: 2007 },
      [
        { id: '20', anilistId: 20, title: 'Naruto', format: 'TV', episodes: 220, season_year: 2002, relationType: 'PREQUEL' },
        { id: '97938', anilistId: 97938, title: 'Boruto: Naruto Next Generations', format: 'TV', episodes: 293, season_year: 2017, relationType: 'SEQUEL' },
        { id: '12979', anilistId: 12979, title: 'Naruto SD: Rock Lee no Seishun Full-Power Ninden', format: 'TV', episodes: 51, relationType: 'SPIN_OFF' },
      ],
      '1735'
    );
    assert.equal(shippudenSeasons.length, 1);
    assert.equal(shippudenSeasons[0].targetId, '1735');
    assert.equal(shippudenSeasons[0].label, 'Season 1');

    // Canonical season derivation stays 1 for Naruto Shippuden & Boruto even with Naruto/Shippuden prequels
    const derivedShippudenSeason = deriveCanonicalSeasonNumber({
      titles: ['Naruto: Shippuden'],
      relations: [{ title: 'Naruto', format: 'TV', relationType: 'PREQUEL', episodes: 220 }],
      currentFormat: 'TV',
    });
    assert.equal(derivedShippudenSeason, 1);
  });

  it('16. Preserves real hub seasonNumbers (e.g. One Piece S1 & S20, Naruto S1-S5) cleanly in buildValidSeasonList', () => {
    const onePieceSeasons = buildValidSeasonList(
      { id: '21', anilistId: 21, title: 'One Piece', format: 'TV', season_year: 1999 },
      [
        { id: '21', anilistId: 21, title: 'One Piece — Season 20', format: 'TV', episodes: 109, seasonNumber: 20, isInternalSeasonHub: true },
        { id: '21', anilistId: 21, title: 'One Piece', format: 'TV', episodes: 4, seasonNumber: 1, isInternalSeasonHub: true },
        { id: '813', anilistId: 813, title: 'Dragon Ball Z', format: 'TV', relationType: 'OTHER' },
      ],
      '21'
    );
    assert.deepEqual(onePieceSeasons.map((s) => s.seasonNumber), [1, 20]);
    assert.deepEqual(onePieceSeasons.map((s) => s.label), ['Season 1', 'Season 20']);
    assert.deepEqual(onePieceSeasons.map((s) => s.episodes), [4, 109]);
  });

  it('17. Cumulative global provider episode matching maps Naruto S2E1->58, Shippuden S11E1->221, One Piece S20E1->892', () => {
    const narutoBuckets = [
      makeBucket(1, Array.from({ length: 57 }, (_, i) => ({ id: `naruto-1x${i + 1}`, episode: i + 1 }))),
      makeBucket(2, Array.from({ length: 43 }, (_, i) => ({ id: `naruto-2x${i + 1}`, episode: 58 + i }))),
    ];
    const narutoMatch = matchEpisodeAcrossSeasonBuckets(narutoBuckets, 1, false, { requestedSeason: 2, declaredMaxSeasons: 5 });
    assert.equal(narutoMatch?.matchedSeason, 2);
    assert.equal(narutoMatch?.matchedRelativeEp, 1);
    assert.equal(narutoMatch?.epObj?.episode, 58);

    const onePieceBuckets = [
      makeBucket(1, Array.from({ length: 4 }, (_, i) => ({ id: `op-1x${i + 1}`, episode: i + 1 }))),
      makeBucket(20, Array.from({ length: 10 }, (_, i) => ({ id: `op-20x${i + 1}`, episode: 892 + i }))),
    ];
    const opMatch = matchEpisodeAcrossSeasonBuckets(onePieceBuckets, 1, false, { requestedSeason: 20, declaredMaxSeasons: 20 });
    assert.equal(opMatch?.matchedSeason, 20);
    assert.equal(opMatch?.matchedRelativeEp, 1);
    assert.equal(opMatch?.epObj?.episode, 892);
  });

  it('18. parseDeclaredRenimeSeasonInfo & extractRenimeBucketsFromInfoEpisodesList distinguish WAW sparse lists vs AnimeSalt count', () => {
    const wawOnePiece = parseDeclaredRenimeSeasonInfo({
      seasonsList: [1, 20],
      episodesList: [{ season: 1, episode: 1 }, { season: 20, episode: 892 }],
    });
    assert.deepEqual(wawOnePiece.explicitSeasons, [1, 20]);
    assert.equal(wawOnePiece.maxCount, 20);

    const animeSaltCountOnly = parseDeclaredRenimeSeasonInfo({
      seasons: [5],
      seasonsList: [5],
      episodesList: [{ season: 1, episode: 1 }],
    });
    assert.deepEqual(animeSaltCountOnly.explicitSeasons, [1]);
    assert.equal(animeSaltCountOnly.maxCount, 5);

    const buckets = extractRenimeBucketsFromInfoEpisodesList({
      episodesList: [
        { id: 'naruto-1x57', season: 1, episode: 57, title: 'S1 Finale' },
        { id: 'naruto-2x1', season: 2, episode: 58, title: 'S2 Premiere' },
        { id: 'naruto-2x2', season: 2, episode: 59, title: 'S2 Ep 2' },
      ],
    });
    assert.equal(buckets.length, 2);
    assert.equal(buckets[0].season, 1);
    assert.equal(buckets[1].season, 2);
    assert.equal(buckets[1].minEp, 58);
  });

  it('19. normalizeAndCleanEpisodes preserves seasonNumber & seasonEpisodeNumber and prevents S1E1 vs S2E1 collisions', () => {
    const cleaned = normalizeAndCleanEpisodes([
      { id: 'naruto-1x1', seasonNumber: 1, seasonEpisodeNumber: 1, number: 1, episodeNumber: 1, title: 'Enter: Naruto Uzumaki!' },
      { id: 'naruto-2x1', seasonNumber: 2, seasonEpisodeNumber: 1, number: 1, episodeNumber: 58, title: 'Hospital Besieged' },
    ], 'TV');
    assert.equal(cleaned.length, 2);
    assert.equal(cleaned[0].seasonNumber, 1);
    assert.equal(cleaned[0].number, 1);
    assert.equal(cleaned[0].episodeNumber, 1);
    assert.equal(cleaned[1].seasonNumber, 2);
    assert.equal(cleaned[1].number, 1);
    assert.equal(cleaned[1].seasonEpisodeNumber, 1);
    assert.equal(cleaned[1].episodeNumber, 58);
  });

  it('20. Reconciles single-season incomplete hub episode count (Firefly Wedding 8->12) and caps ongoing releasing shows to aired count', () => {
    assert.equal(
      reconcileSingleSeasonHubEpisodeCount({
        hubEpisodeCount: 8,
        totalMetaEpisodes: 12,
        status: 'FINISHED',
      }),
      12
    );
    assert.equal(
      reconcileSingleSeasonHubEpisodeCount({
        hubEpisodeCount: 8,
        totalMetaEpisodes: 24,
        status: 'RELEASING',
        nextAiringEpisode: 10,
      }),
      9
    );

    const singleSeasonAligned = buildValidSeasonList(
      { id: '205909', anilistId: 205909, title: 'Firefly Wedding', format: 'TV', episodes: 12, season_year: 2026 },
      [
        {
          id: '205909',
          anilistId: 205909,
          title: 'Firefly Wedding',
          format: 'TV',
          episodes: 8,
          seasonNumber: 1,
          isInternalSeasonHub: true,
        },
      ],
      '205909'
    );
    assert.equal(singleSeasonAligned.length, 1);
    assert.equal(singleSeasonAligned[0].episodes, 12);
  });

  it('21. shouldHoldPlaybackErrorState blocks premature Stream Unavailable while settling, discovering, or auto-selecting fallback streams', () => {
    assert.equal(
      shouldHoldPlaybackErrorState({
        isAnimeInfoSettled: false,
        isCheckingServers: false,
        isResolvingSdkStream: false,
        isLoadingDbEpisode: false,
        isAniVaultSwitching: null,
        switchingProviderId: null,
        aniVaultServersLoading: false,
      }),
      true
    );
    assert.equal(
      shouldHoldPlaybackErrorState({
        isAnimeInfoSettled: true,
        isCheckingServers: false,
        isResolvingSdkStream: false,
        isLoadingDbEpisode: false,
        isAniVaultSwitching: null,
        switchingProviderId: null,
        aniVaultServersLoading: true,
      }),
      true
    );
    assert.equal(
      shouldHoldPlaybackErrorState({
        isAnimeInfoSettled: true,
        isCheckingServers: false,
        isResolvingSdkStream: false,
        isLoadingDbEpisode: false,
        isAniVaultSwitching: null,
        switchingProviderId: null,
        aniVaultServersLoading: false,
        hasAvailableFallbackServers: true,
        isManualSelection: false,
      }),
      true
    );
    assert.equal(
      shouldHoldPlaybackErrorState({
        isAnimeInfoSettled: true,
        isCheckingServers: false,
        isResolvingSdkStream: false,
        isLoadingDbEpisode: false,
        isAniVaultSwitching: null,
        switchingProviderId: null,
        aniVaultServersLoading: false,
        hasAvailableFallbackServers: true,
        hasExplicitPlayerError: true,
      }),
      false
    );
  });

  it('22. rankCategorizedServerItems places working healthy streams before MegaPlay/Vidstream/CF without dropping any server', () => {
    const input = [
      { id: 'megaplay-dub', name: 'MegaPlay', provider: 'megaplay', playbackType: 'hls' as const },
      { id: 'anikoto-vidstream-2-dub', name: 'Vidstream-2', provider: 'anikoto:Vidstream-2', playbackType: 'hls' as const },
      { id: 'kaa-cf', name: 'KAA CF', provider: 'anivexa:kaa', playbackType: 'iframe' as const, status: 'cloudflare_protected' as const },
      { id: 'anikoto-vidplay-dub', name: 'VidPlay', provider: 'anikoto:VidPlay', playbackType: 'hls' as const },
      { id: 'zoko-dub', name: 'ZokoAnime', provider: 'zokoanime:english', playbackType: 'hls' as const },
      { id: 'reanime-hd1', name: 'ReAnime HD-1', provider: 'anivexa:reanime', playbackType: 'hls' as const },
    ];
    const ranked = rankCategorizedServerItems(input);
    assert.equal(ranked.length, input.length);
    assert.deepEqual(
      ranked.map((s) => s.id),
      ['reanime-hd1', 'anikoto-vidplay-dub', 'zoko-dub', 'anikoto-vidstream-2-dub', 'megaplay-dub', 'kaa-cf']
    );
  });
});
