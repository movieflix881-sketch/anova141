import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  collectPosterCandidates,
  isValidPosterUrl,
  pickBestValidPoster,
  scoreSearchCardRelevance,
} from '../server/anivaultClient';
import {
  filterAndDeduplicateAnimes,
  mapAnime,
} from '../src/lib/api';
import {
  fuzzySearchAnime,
  normalizeString,
  quickFilterLocalAnime,
} from '../src/lib/fuzzySearch';
import { COMPREHENSIVE_ANIME_CATALOG } from '../src/data/animeDatabase';

describe('Search Cards & 4-Tier Poster Priority', () => {
  it('enforces 4-tier poster priority: AniList > MAL > primary > provider and ignores invalid URLs', () => {
    const poster1 = pickBestValidPoster({
      anilist: ['https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx113415-bbBWj4pEFseh.jpg'],
      mal: ['https://cdn.myanimelist.net/images/anime/1171/109222l.jpg'],
      primary: ['https://provider.example.com/primary.jpg'],
      provider: ['https://provider.example.com/thumb.jpg'],
    });
    assert.equal(poster1, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx113415-bbBWj4pEFseh.jpg');

    const poster2 = pickBestValidPoster({
      anilist: ['', 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/default.jpg', 'data:image/svg+xml;utf8,<svg></svg>'],
      mal: ['https://cdn.myanimelist.net/images/anime/1171/109222l.jpg'],
      primary: ['https://provider.example.com/primary.jpg'],
      provider: ['https://provider.example.com/thumb.jpg'],
    });
    assert.equal(poster2, 'https://cdn.myanimelist.net/images/anime/1171/109222l.jpg');

    const poster3 = pickBestValidPoster({
      anilist: [null],
      mal: ['/default.jpg'],
      primary: ['https://provider.example.com/primary.jpg'],
      provider: ['https://provider.example.com/thumb.jpg'],
    });
    assert.equal(poster3, 'https://provider.example.com/primary.jpg');

    const poster4 = pickBestValidPoster({
      anilist: [],
      mal: [],
      primary: [''],
      provider: ['https://provider.example.com/thumb.jpg'],
    });
    assert.equal(poster4, 'https://provider.example.com/thumb.jpg');

    assert.equal(isValidPosterUrl('https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/default.jpg'), false);
    assert.equal(isValidPosterUrl('data:image/svg+xml,<svg/>'), false);
    assert.equal(isValidPosterUrl('/api/image-proxy?url=https%3A%2F%2Fexample.com%2Fa.jpg'), true);

    const cands = collectPosterCandidates({
      anilist: ['https://s4.anilist.co/a.jpg'],
      mal: ['https://cdn.myanimelist.net/b.jpg'],
      primary: ['https://p.example/c.jpg'],
      provider: ['https://p.example/d.jpg'],
    });
    assert.deepEqual(cands, [
      'https://s4.anilist.co/a.jpg',
      'https://cdn.myanimelist.net/b.jpg',
      'https://p.example/c.jpg',
      'https://p.example/d.jpg',
    ]);
  });

  it('preserves canonical IDs, native Japanese title, and does not force subAvailable=true when absent', () => {
    const mapped = mapAnime({
      id: '131573',
      anilistId: 131573,
      malId: 48561,
      title: 'JUJUTSU KAISEN 0',
      englishTitle: 'JUJUTSU KAISEN 0',
      romajiTitle: 'Gekijouban Jujutsu Kaisen 0',
      japaneseTitle: '劇場版 呪術廻戦 0',
      alternateTitles: ['Jujutsu Kaisen 0 Movie'],
      format: 'MOVIE',
      year: 2021,
      coverImage: {
        extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx131573-b5q7.jpg',
      },
      malImage: 'https://cdn.myanimelist.net/images/anime/1121/119044l.jpg',
      poster: '',
    });

    assert.equal(mapped.anilistId, 131573);
    assert.equal(mapped.malId, 48561);
    assert.equal(mapped.japaneseTitle, '劇場版 呪術廻戦 0');
    assert.equal(mapped.format, 'MOVIE');
    assert.equal(mapped.poster, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx131573-b5q7.jpg');
    assert.equal(mapped.posterCandidates?.length, 2);
    assert.equal(mapped.subAvailable, undefined);
    assert.equal(mapped.dubAvailable, undefined);
  });

  it('collapses empty-poster year-less catalog stubs into canonical API entries without losing distinct movies/seasons', () => {
    const canonicalMovie = mapAnime({
      id: '131573',
      anilistId: 131573,
      malId: 48561,
      title: 'JUJUTSU KAISEN 0',
      japaneseTitle: '劇場版 呪術廻戦 0',
      format: 'MOVIE',
      type: 'Movie',
      year: 2021,
      poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx131573.jpg',
    });
    const localMovieStub = mapAnime({
      id: 'jujutsu-kaisen-0',
      title: 'Jujutsu Kaisen 0',
      type: 'Movie',
      format: 'MOVIE',
      poster: '',
    });
    const tvSeries = mapAnime({
      id: '113415',
      anilistId: 113415,
      malId: 40748,
      title: 'JUJUTSU KAISEN',
      japaneseTitle: '呪術廻戦',
      format: 'TV',
      type: 'TV',
      year: 2020,
      poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx113415.jpg',
    });

    const deduped = filterAndDeduplicateAnimes([localMovieStub, canonicalMovie, tvSeries]);
    assert.equal(deduped.length, 2, 'Local stub must merge into canonical movie while keeping TV separate');
    assert.equal(deduped[0].id, '131573');
    assert.equal(deduped[0].poster, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx131573.jpg');
    assert.equal(deduped[1].id, '113415');
  });

  it('preserves Japanese characters in fuzzy search normalization so Japanese-only queries match only real Japanese items', () => {
    assert.equal(normalizeString('氷の城壁'), '氷の城壁');
    const catalog = [
      mapAnime({ id: '1', title: 'Koori no Jouheki', japaneseTitle: '氷の城壁', poster: 'https://example.com/a.jpg' }),
      mapAnime({ id: '2', title: 'Naruto', japaneseTitle: 'ナルト', poster: 'https://example.com/b.jpg' }),
    ];
    const matches = fuzzySearchAnime('氷の城壁', catalog);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].id, '1');
  });
});

describe('Season Cards UI, English Card Titles & Accurate Recommendations', () => {
  it('prefers English titles in mapAnime over Romaji fallback', () => {
    const mapped = mapAnime({
      id: '21459',
      anilistId: 21459,
      malId: 31964,
      title: 'Boku no Hero Academia',
      englishTitle: 'My Hero Academia',
      romajiTitle: 'Boku no Hero Academia',
      japaneseTitle: '僕のヒーローアカデミア',
      format: 'TV',
      poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx21459-nYh85uj2Fuwr.jpg',
    });
    assert.equal(mapped.title, 'My Hero Academia');
    assert.equal(mapped.englishTitle, 'My Hero Academia');
  });

  it('corrects shifted/mismatched MAL recommendation images and Romaji titles via AniList ID matching', async () => {
    const { enrichRecommendationsWithAniList } = await import('../server/anivaultClient');
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async (input: any) => {
        const url = String(input);
        const mockAl: Record<string, any> = {
          '990269': { idMal: 990269, title: 'Bleach', posterOriginal: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx269-d2GmRkJbMopq.png' },
          '9934572': { idMal: 9934572, title: 'Black Clover', posterOriginal: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx97940-fyh8o7gNbha0.png' },
          '9901604': { idMal: 9901604, title: 'Katekyou Hitman REBORN!', posterOriginal: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1604-W2q38L4OCGLI.png' },
        };
        const mockMal: Record<string, any> = {
          '990269': { malId: 990269, title: 'Bleach', titleEnglish: 'Bleach', episodes: 366, score: 7.9, type: 'TV' },
          '9934572': { malId: 9934572, title: 'Black Clover', titleEnglish: 'Black Clover', episodes: 170, score: 8.1, type: 'TV' },
          '9901604': { malId: 9901604, title: 'Katekyou Hitman Reborn!', titleEnglish: 'REBORN!', episodes: 203, score: 7.7, type: 'TV' },
        };
        const idMatch = url.match(/malId=(\d+)/);
        const mId = idMatch?.[1] || '';
        if (url.includes('/api/anilist/anime') && mockAl[mId]) {
          return new Response(JSON.stringify({ data: mockAl[mId] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.includes('/api/anime?malId=') && mockMal[mId]) {
          return new Response(JSON.stringify({ data: mockMal[mId] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }) as any;

      const enriched = await enrichRecommendationsWithAniList([
        { animeId: 990269, title: 'Bleach', image: 'https://cdn.myanimelist.net/images/anime/WRONG_BLACK_CLOVER.jpg' },
        { animeId: 9934572, title: 'Black Clover', image: 'https://cdn.myanimelist.net/images/anime/WRONG_ONE_PIECE.jpg' },
        { animeId: 9901604, title: 'Katekyou Hitman Reborn!', image: 'https://cdn.myanimelist.net/images/anime/WRONG_OTHER.jpg' },
      ]);

      assert.equal(enriched.length, 3);
      assert.equal(enriched[0].title, 'Bleach');
      assert.equal(enriched[0].poster, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx269-d2GmRkJbMopq.png');
      assert.equal(enriched[1].title, 'Black Clover');
      assert.equal(enriched[1].poster, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx97940-fyh8o7gNbha0.png');
      assert.equal(enriched[2].title, 'REBORN!');
      assert.equal(enriched[2].poster, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1604-W2q38L4OCGLI.png');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('removes inline Season selectors from Episodes and renders separate serial-ordered Season cards', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const watchSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/Watch.tsx'), 'utf8');
    const detailSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/Detail.tsx'), 'utf8');
    const lowerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AnimeLowerSections.tsx'), 'utf8');

    assert.equal(watchSrc.includes('aria-label="Anime seasons"'), false, 'No Season selector inside Watch Episodes');
    assert.equal(detailSrc.includes('aria-label="Detail page seasons"'), false, 'No Season selector inside Detail Episodes');
    assert.ok(lowerSrc.includes('aria-label="Seasons"'), 'Separate Seasons cards rail exists below Episodes');
    assert.ok(lowerSrc.includes('aria-label="Watch Order and Related Anime"'), 'Watch Order remains separate');
    assert.ok(lowerSrc.includes('Number(a.seasonNumber) - Number(b.seasonNumber)'), 'Seasons sort in serial order');
    assert.ok(detailSrc.includes('setEpisodes([])'), 'Detail page clears stale episodes when switching seasons');
  });
});

describe('Strict Search Relevance & Zero Unrelated Results', () => {
  it('excludes unrelated titles like My Hero Academia, Violet Evergarden, and Frieren when searching "demon"', () => {
    const mappedCatalog = COMPREHENSIVE_ANIME_CATALOG.map((item) => mapAnime(item));
    const hits = fuzzySearchAnime('demon', mappedCatalog);
    const hitTitles = hits.map((h) => String(h.title || '').toLowerCase());

    assert.ok(
      hitTitles.some((t) => t.includes('demon slayer')),
      'Expected Demon Slayer hits for query "demon"'
    );
    assert.equal(
      hitTitles.some((t) => t.includes('my hero academia')),
      false,
      'Must NOT match My Hero Academia on "demon"'
    );
    assert.equal(
      hitTitles.some((t) => t.includes('violet evergarden')),
      false,
      'Must NOT match Violet Evergarden on "demon"'
    );
    assert.equal(
      hitTitles.some((t) => t.includes('frieren')),
      false,
      'Must NOT match Frieren on "demon"'
    );
  });

  it('quickFilterLocalAnime prioritizes exact word prefixes and valid posters', () => {
    const items = [
      mapAnime({
        id: 'stub-1',
        title: 'Demon Slayer: Kimetsu no Yaiba',
        poster: '',
        rating: 8.7,
      }),
      mapAnime({
        id: 'real-1',
        title: 'Demon Slayer: Kimetsu no Yaiba',
        englishTitle: 'Demon Slayer: Kimetsu no Yaiba',
        poster: 'https://s4.zanix.tr/poster/demon-slayer.jpg',
        rating: 8.7,
        dubAvailable: true,
      }),
      mapAnime({
        id: 'noise-1',
        title: 'Violet Evergarden',
        poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx21827.jpg',
        rating: 8.6,
      }),
    ];

    const quickHits = quickFilterLocalAnime('demon', items, 5);
    assert.equal(quickHits.length, 2);
    assert.equal(quickHits[0].id, 'real-1', 'Postered canonical result must outrank empty-poster duplicate');
  });

  it('scoreSearchCardRelevance scores Demon Slayer high and unrelated Onigiri/Shiki/MHA as 0', () => {
    const demonSlayer = scoreSearchCardRelevance(
      {
        title: 'Demon Slayer: Kimetsu no Yaiba',
        englishTitle: 'Demon Slayer: Kimetsu no Yaiba',
        poster: 'https://s4.zanix.tr/poster/demon-slayer.jpg',
        format: 'TV',
        dubAvailable: true,
        subAvailable: true,
        rating: 8.7,
      },
      'demon'
    );
    const mugenTrain = scoreSearchCardRelevance(
      {
        title: 'Demon Slayer: Kimetsu no Yaiba - The Movie: Mugen Train',
        englishTitle: 'Demon Slayer: Kimetsu no Yaiba - The Movie: Mugen Train',
        poster: 'https://s4.zanix.tr/poster/mugen.jpg',
        format: 'MOVIE',
        rating: 8.4,
      },
      'demon'
    );
    const kimetsuAlias = scoreSearchCardRelevance(
      {
        title: 'Kimetsu no Yaiba',
        poster: 'https://cdn.myanimelist.net/images/anime/1286/99889l.jpg',
        format: 'TV',
      },
      'demon'
    );

    assert.ok(demonSlayer > 1000);
    assert.ok(mugenTrain > 1000);
    assert.ok(kimetsuAlias > 0);

    assert.equal(scoreSearchCardRelevance({ title: 'Onigiri' }, 'demon'), 0);
    assert.equal(scoreSearchCardRelevance({ title: 'Shiki' }, 'demon'), 0);
    assert.equal(scoreSearchCardRelevance({ title: 'My Hero Academia: Final Season' }, 'demon'), 0);
    assert.equal(scoreSearchCardRelevance({ title: 'Violet Evergarden' }, 'demon'), 0);
  });
});

