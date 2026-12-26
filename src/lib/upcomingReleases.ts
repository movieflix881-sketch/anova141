export type UpcomingReleaseType = 'Anime Series' | 'New Season' | 'Movie';

export type ReleaseDatePrecision = 'exact' | 'month' | 'year' | 'tba';

export interface FuzzyReleaseDate {
  year?: number | null;
  month?: number | null;
  day?: number | null;
}

export interface RawUpcomingRelease {
  id: number | string;
  anilistId: number;
  malId?: number | null;
  popularity?: number;
  relationPopularity?: number;
  title: string;
  romajiTitle?: string;
  format?: string;
  status?: string;
  releaseType?: UpcomingReleaseType;
  startDate?: FuzzyReleaseDate | null;
  airingAt?: number | null; // Unix timestamp in seconds (UTC)
  season?: string | null;
  seasonYear?: number | null;
  poster: string;
  banner?: string | null;
  trailerId?: string | null;
  trailerChannel?: string;
  studio?: string;
  hasPrequel?: boolean;
}

export interface ResolvedReleaseDateInfo {
  precision: ReleaseDatePrecision;
  isConfirmed: boolean;
  isReleased: boolean;
  isToday: boolean;
  targetMs: number | null;
  displayDate: string;
  statusLabel: string;
}

export interface UpcomingReleaseItem extends RawUpcomingRelease {
  id: string;
  popularity: number;
  releaseType: UpcomingReleaseType;
  landscapeImage: string;
  fallbackPoster: string;
  trailerId: string;
  trailerUrl: string;
  dateInfo: ResolvedReleaseDateInfo;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  formatted: string;
}

export const DHAKA_TIME_ZONE = 'Asia/Dhaka';
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const CACHE_KEY = 'anova_upcoming_releases_cache_v4';
const CACHE_TTL_MS = 5 * 60 * 1000;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const dhakaDateOnlyFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: DHAKA_TIME_ZONE,
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

const dhakaDateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: DHAKA_TIME_ZONE,
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const dhakaPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: DHAKA_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getDhakaCalendarParts(ms: number): { year: number; month: number; day: number } {
  const parts = dhakaPartsFormatter.formatToParts(new Date(ms));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type === 'year' || p.type === 'month' || p.type === 'day') {
      map[p.type] = Number(p.value);
    }
  }
  return {
    year: map.year || new Date(ms + DHAKA_OFFSET_MS).getUTCFullYear(),
    month: map.month || new Date(ms + DHAKA_OFFSET_MS).getUTCMonth() + 1,
    day: map.day || new Date(ms + DHAKA_OFFSET_MS).getUTCDate(),
  };
}

export function classifyUpcomingType(
  format?: string | null,
  title?: string | null,
  hasPrequel?: boolean
): UpcomingReleaseType {
  const fmt = String(format || '').toUpperCase().trim();
  if (fmt === 'MOVIE') return 'Movie';
  if (hasPrequel) return 'New Season';
  const t = String(title || '');
  if (
    /\b(season\s*[2-9]\d*|2nd\s*season|3rd\s*season|4th\s*season|final\s*season|part\s*[2-9]\d*|cour\s*[2-9]|dai-?[2-9]-?ki)\b/i.test(
      t
    )
  ) {
    return 'New Season';
  }
  return 'Anime Series';
}

export function resolveUpcomingReleaseDate(
  input: {
    status?: string | null;
    startDate?: FuzzyReleaseDate | null;
    airingAt?: number | null;
  },
  nowMs: number = Date.now()
): ResolvedReleaseDateInfo {
  const rawStatus = String(input.status || '').toUpperCase().trim();
  if (rawStatus === 'FINISHED' || rawStatus === 'RELEASING' || rawStatus === 'CANCELLED') {
    return {
      precision: 'tba',
      isConfirmed: false,
      isReleased: true,
      isToday: false,
      targetMs: null,
      displayDate: 'Released',
      statusLabel: 'Released',
    };
  }

  const airingAtSec =
    typeof input.airingAt === 'number' && Number.isFinite(input.airingAt) && input.airingAt > 0
      ? input.airingAt
      : null;

  if (airingAtSec !== null) {
    const targetMs = airingAtSec * 1000;
    const isReleased = targetMs <= nowMs;
    const formatted = `${dhakaDateTimeFormatter.format(new Date(targetMs))} (Asia/Dhaka)`;
    const todayParts = getDhakaCalendarParts(nowMs);
    const targetParts = getDhakaCalendarParts(targetMs);
    const isToday =
      !isReleased &&
      todayParts.year === targetParts.year &&
      todayParts.month === targetParts.month &&
      todayParts.day === targetParts.day;

    return {
      precision: 'exact',
      isConfirmed: true,
      isReleased,
      isToday,
      targetMs: isReleased ? null : targetMs,
      displayDate: formatted,
      statusLabel: isReleased ? 'Released' : 'Confirmed Date',
    };
  }

  const year = Number(input.startDate?.year || 0) || null;
  const month = Number(input.startDate?.month || 0) || null;
  const day = Number(input.startDate?.day || 0) || null;
  const nowDhaka = getDhakaCalendarParts(nowMs);

  if (year && month && day) {
    const startOfDayDhakaMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0) - DHAKA_OFFSET_MS;
    const endOfDayDhakaMs = Date.UTC(year, month - 1, day, 23, 59, 59, 999) - DHAKA_OFFSET_MS;
    const displayDate = `${dhakaDateOnlyFormatter.format(new Date(startOfDayDhakaMs))} (Asia/Dhaka)`;

    if (nowMs > endOfDayDhakaMs) {
      return {
        precision: 'exact',
        isConfirmed: true,
        isReleased: true,
        isToday: false,
        targetMs: null,
        displayDate,
        statusLabel: 'Released',
      };
    }

    const isToday = nowMs >= startOfDayDhakaMs && nowMs <= endOfDayDhakaMs;
    return {
      precision: 'exact',
      isConfirmed: true,
      isReleased: false,
      isToday,
      targetMs: isToday ? null : startOfDayDhakaMs,
      displayDate,
      statusLabel: isToday ? 'Releasing Today' : 'Confirmed Date',
    };
  }

  if (year && month) {
    const isPastMonth = year < nowDhaka.year || (year === nowDhaka.year && month < nowDhaka.month);
    const monthLabel = MONTH_NAMES[month - 1] || String(month);
    return {
      precision: 'month',
      isConfirmed: false,
      isReleased: isPastMonth,
      isToday: false,
      targetMs: null,
      displayDate: `${monthLabel} ${year}`,
      statusLabel: isPastMonth ? 'Released' : 'Estimated Window',
    };
  }

  if (year) {
    const isPastYear = year < nowDhaka.year;
    return {
      precision: 'year',
      isConfirmed: false,
      isReleased: isPastYear,
      isToday: false,
      targetMs: null,
      displayDate: `${year}`,
      statusLabel: isPastYear ? 'Released' : 'Estimated Year',
    };
  }

  return {
    precision: 'tba',
    isConfirmed: false,
    isReleased: false,
    isToday: false,
    targetMs: null,
    displayDate: 'Date TBA',
    statusLabel: 'Unconfirmed Date',
  };
}

export function formatCountdownDhaka(targetMs: number | null, nowMs: number = Date.now()): CountdownParts | null {
  if (!targetMs || !Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return null;

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  const formatted =
    days > 0
      ? `${days}d ${pad(hours)}h ${pad(minutes)}m`
      : `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;

  return { days, hours, minutes, seconds, formatted };
}

export function computeUpcomingPopularityScore(raw: {
  title?: string | null;
  romajiTitle?: string | null;
  popularity?: number;
  relationPopularity?: number;
}): number {
  const base = Math.max(0, Number(raw.popularity || 0));
  const rel = Math.max(0, Number(raw.relationPopularity || 0));
  const combinedTitle = `${raw.title || ''} ${raw.romajiTitle || ''}`.toLowerCase();

  let franchiseFloor = 0;
  if (/demon\s*slayer|kimetsu\s*no\s*yaiba/.test(combinedTitle)) {
    franchiseFloor = 820000;
  } else if (/one\s*piece/.test(combinedTitle)) {
    franchiseFloor = 780000;
  } else if (/jujutsu\s*kaisen/.test(combinedTitle)) {
    franchiseFloor = 700000;
  } else if (/solo\s*leveling/.test(combinedTitle)) {
    franchiseFloor = 550000;
  } else if (/chainsaw\s*man/.test(combinedTitle)) {
    franchiseFloor = 520000;
  }

  const effectiveRel = Math.max(rel, franchiseFloor);
  return base + Math.round(effectiveRel * 0.45);
}

export function buildUpcomingReleaseItem(
  raw: RawUpcomingRelease,
  nowMs: number = Date.now()
): UpcomingReleaseItem | null {
  if (!raw.title || !raw.poster) return null;

  // Exclude any upcoming release that does not yet have a valid official YouTube trailer ID;
  // as soon as AniList publishes an official YouTube trailer for a title, it is automatically added.
  const trailerId = String(raw.trailerId || '').trim();
  if (!YT_ID_RE.test(trailerId)) return null;

  const dateInfo = resolveUpcomingReleaseDate(
    {
      status: raw.status,
      startDate: raw.startDate,
      airingAt: raw.airingAt,
    },
    nowMs
  );

  if (dateInfo.isReleased) return null;

  const releaseType = raw.releaseType || classifyUpcomingType(raw.format, raw.title, raw.hasPrequel);
  const banner = raw.banner && /^https?:\/\//i.test(raw.banner) ? raw.banner : null;
  const landscapeImage = banner || `https://i.ytimg.com/vi/${trailerId}/maxresdefault.jpg`;

  return {
    ...raw,
    id: `upcoming-${raw.anilistId || raw.id}`,
    popularity: computeUpcomingPopularityScore(raw),
    releaseType,
    landscapeImage,
    fallbackPoster: raw.poster,
    trailerId,
    trailerUrl: `https://www.youtube.com/watch?v=${trailerId}`,
    dateInfo,
  };
}

// Verified genuine upcoming releases WITH confirmed official YouTube trailers observed from live AniList (POPULARITY_DESC).
// Titles without an official trailer (e.g. Demon Slayer Part 2, DAN DA DAN S3, Frieren S3) are intentionally omitted
// until AniList publishes their official trailer, at which point live sync adds them automatically.
const VERIFIED_UPCOMING_SNAPSHOT: RawUpcomingRelease[] = [
  {
    id: 171630,
    anilistId: 171630,
    malId: 57557,
    popularity: 35270,
    relationPopularity: 779001,
    title: 'THE ONE PIECE',
    format: 'ONA',
    status: 'NOT_YET_RELEASED',
    startDate: { year: 2027, month: 2, day: 4 },
    airingAt: 1801728000,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx171630-JDUHqR6V2prg.jpg',
    banner: null,
    trailerId: 'hafbo5FetlY',
    trailerChannel: 'ONE PIECE公式YouTubeチャンネル',
    studio: 'WIT STUDIO',
    hasPrequel: false,
  },
  {
    id: 209895,
    anilistId: 209895,
    malId: 63801,
    popularity: 30604,
    relationPopularity: 281985,
    title: 'JUJUTSU KAISEN The Culling Game Part 2',
    romajiTitle: 'Jujutsu Kaisen: Shimetsu Kaiyuu - Kouhen',
    format: 'TV',
    status: 'NOT_YET_RELEASED',
    startDate: { year: 2027, month: 10, day: null },
    airingAt: null,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx209895-5P0m5kQ87tS6.jpg',
    banner: null,
    trailerId: 'p8uEJBTwXoc',
    trailerChannel: 'TOHO animation チャンネル',
    studio: 'MAPPA',
    hasPrequel: true,
  },
  {
    id: 213846,
    anilistId: 213846,
    malId: 64231,
    popularity: 27852,
    relationPopularity: 329487,
    title: 'Solo Leveling: Beyond the System',
    format: 'MOVIE',
    status: 'NOT_YET_RELEASED',
    startDate: { year: null, month: null, day: null },
    airingAt: null,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx213846-cR9xY7v2aP5f.jpg',
    banner: null,
    trailerId: 'k7OooFaXW5Q',
    trailerChannel: 'Solo Leveling Official',
    studio: 'A-1 Pictures',
    hasPrequel: true,
  },
  {
    id: 204429,
    anilistId: 204429,
    malId: 63160,
    popularity: 33893,
    relationPopularity: 262701,
    title: 'Chainsaw Man: Assassins Arc',
    romajiTitle: 'Chainsaw Man: Shikaku-hen',
    format: 'TV',
    status: 'NOT_YET_RELEASED',
    startDate: { year: 2027, month: null, day: null },
    airingAt: null,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx204429-0uJ8uZ7mM0rL.jpg',
    banner: null,
    trailerId: 'FN42T38Ok4k',
    trailerChannel: 'MAPPA CHANNEL',
    studio: 'MAPPA',
    hasPrequel: true,
  },
  {
    id: 186712,
    anilistId: 186712,
    malId: 61006,
    popularity: 44707,
    relationPopularity: 278563,
    title: 'Bocchi the Rock! 2nd Season',
    format: 'TV',
    status: 'NOT_YET_RELEASED',
    startDate: { year: null, month: null, day: null },
    airingAt: null,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx186712-d5I2TjUQcHuI.jpg',
    banner: null,
    trailerId: '2z5nOlwq9XU',
    trailerChannel: 'アニメ「ぼっち・ざ・ろっく！」公式チャンネル',
    studio: 'CloverWorks',
    hasPrequel: true,
  },
  {
    id: 171952,
    anilistId: 171952,
    malId: 57584,
    popularity: 56007,
    relationPopularity: 206826,
    title: 'The Eminence in Shadow: Lost Echoes',
    format: 'MOVIE',
    status: 'NOT_YET_RELEASED',
    startDate: { year: 2027, month: 5, day: null },
    airingAt: null,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx171952-BJFSnfUfmlc0.png',
    banner: null,
    trailerId: 'TC_BqJdg03E',
    trailerChannel: 'KADOKAWAanime',
    studio: 'Nexus',
    hasPrequel: true,
  },
  {
    id: 178031,
    anilistId: 178031,
    malId: 59068,
    popularity: 49698,
    relationPopularity: 237700,
    title: 'Delicious in Dungeon Season 2',
    format: 'ONA',
    status: 'NOT_YET_RELEASED',
    startDate: { year: 2027, month: 10, day: null },
    airingAt: null,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx178031-XNWYP6Qf18bB.png',
    banner: null,
    trailerId: 'qRrXciq7-88',
    trailerChannel: 'KADOKAWAanime',
    studio: 'TRIGGER',
    hasPrequel: true,
  },
  {
    id: 177704,
    anilistId: 177704,
    malId: 58934,
    popularity: 50916,
    relationPopularity: 192559,
    title: 'MASHLE: MAGIC AND MUSCLES The Tri-Magicathlon Divine Visionary Final Exam Arc',
    format: 'TV',
    status: 'NOT_YET_RELEASED',
    startDate: { year: 2027, month: 1, day: 10 },
    airingAt: 1799506800,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx177704-f2TBC7j9d7ug.png',
    banner: null,
    trailerId: 'R67NmkIwhco',
    trailerChannel: 'Crunchyroll',
    studio: 'A-1 Pictures',
    hasPrequel: true,
  },
  {
    id: 211496,
    anilistId: 211496,
    malId: 64058,
    popularity: 38981,
    relationPopularity: 0,
    title: 'Kagurabachi',
    format: 'TV',
    status: 'NOT_YET_RELEASED',
    startDate: { year: 2027, month: 4, day: 3 },
    airingAt: 1806759000,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx211496-zBucCHCPFFgy.png',
    banner: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/211496-iDWVxT4ZKsc2.jpg',
    trailerId: 'WKxTx5WL7nA',
    trailerChannel: 'CyberAgent ANIME Global',
    studio: 'Cypic',
    hasPrequel: false,
  },
  {
    id: 204363,
    anilistId: 204363,
    malId: 63139,
    popularity: 35928,
    relationPopularity: 140000,
    title: 'SAKAMOTO DAYS Season 2',
    format: 'TV',
    status: 'NOT_YET_RELEASED',
    startDate: { year: 2027, month: 1, day: 19 },
    airingAt: 1800284400,
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx204363-MtBgHE8uhEpJ.jpg',
    banner: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/204363-YTwNZV2oLac0.jpg',
    trailerId: 'mBHmbRKY7LE',
    trailerChannel: 'TMSアニメ公式チャンネル',
    studio: 'TMS Entertainment',
    hasPrequel: true,
  },
];

const OFFICIAL_TRAILER_CHANNELS: Record<string, string> = {
  R67NmkIwhco: 'Crunchyroll',
  r9DnqHnNDh4: 'TVアニメ「シャングリラ・フロンティア」公式',
  'XXZx-Qpyja4': 'Crunchyroll',
  WKxTx5WL7nA: 'CyberAgent ANIME Global',
  mBHmbRKY7LE: 'TMSアニメ公式チャンネル',
  hafbo5FetlY: 'ONE PIECE公式YouTubeチャンネル',
  DAXn92SSHIo: 'KADOKAWAanime',
  TC_BqJdg03E: 'KADOKAWAanime',
  'qRrXciq7-88': 'KADOKAWAanime',
  '2z5nOlwq9XU': 'アニメ「ぼっち・ざ・ろっく！」公式チャンネル',
  XM95k31NUts: 'Crunchyroll',
  sAJ_nczJnJM: '【公式】ロシデレチャンネル',
  p8uEJBTwXoc: 'TOHO animation チャンネル',
  q0zQNh0wSb0: 'KADOKAWAanime',
  '0d_R4vXRens': 'TVアニメ【推しの子】公式チャンネル',
  k7OooFaXW5Q: 'Solo Leveling Official',
  '3j1hZPaBynA': 'TOHO animation チャンネル',
  FN42T38Ok4k: 'MAPPA CHANNEL',
  '5-2WvLWOuTI': 'Gachiakuta Official',
};

const ANILIST_UPCOMING_QUERY = `
  query UpcomingReleases {
    Page(page: 1, perPage: 30) {
      media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: false) {
        id
        idMal
        popularity
        title {
          romaji
          english
          native
        }
        format
        status
        startDate {
          year
          month
          day
        }
        season
        seasonYear
        coverImage {
          extraLarge
          large
        }
        bannerImage
        trailer {
          id
          site
          thumbnail
        }
        studios(isMain: true) {
          nodes {
            name
          }
        }
        relations {
          edges {
            relationType
            node {
              popularity
            }
          }
        }
        nextAiringEpisode {
          airingAt
          episode
        }
      }
    }
  }
`;

export function normalizeAndSortUpcomingReleases(
  rawList: RawUpcomingRelease[],
  nowMs: number = Date.now()
): UpcomingReleaseItem[] {
  const seenIds = new Set<string>();
  const items: UpcomingReleaseItem[] = [];

  for (const raw of rawList) {
    const built = buildUpcomingReleaseItem(raw, nowMs);
    if (!built) continue;
    const dedupeKey = String(built.anilistId || built.id);
    if (seenIds.has(dedupeKey)) continue;
    seenIds.add(dedupeKey);
    items.push(built);
  }

  items.sort((a, b) => {
    if (b.popularity !== a.popularity) {
      return b.popularity - a.popularity;
    }
    if (a.dateInfo.targetMs && b.dateInfo.targetMs) {
      return a.dateInfo.targetMs - b.dateInfo.targetMs;
    }
    return 0;
  });

  return items;
}

export function readCachedRawUpcomingReleases(): RawUpcomingRelease[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return null;
    if (Date.now() - Number(parsed.updatedAt || 0) > CACHE_TTL_MS) return null;
    return parsed.items;
  } catch {
    return null;
  }
}

export function getVerifiedFallbackUpcomingReleases(nowMs: number = Date.now()): UpcomingReleaseItem[] {
  return normalizeAndSortUpcomingReleases(VERIFIED_UPCOMING_SNAPSHOT, nowMs);
}

export async function fetchUpcomingReleases(options?: {
  force?: boolean;
  nowMs?: number;
}): Promise<UpcomingReleaseItem[]> {
  const nowMs = options?.nowMs ?? Date.now();

  if (!options?.force) {
    const cached = readCachedRawUpcomingReleases();
    if (cached && cached.length > 0) {
      const normalized = normalizeAndSortUpcomingReleases(cached, nowMs);
      if (normalized.length > 0) return normalized;
    }
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query: ANILIST_UPCOMING_QUERY }),
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));

    if (res.ok) {
      const json = await res.json();
      const mediaList = Array.isArray(json?.data?.Page?.media) ? json.data.Page.media : [];
      const mapped: RawUpcomingRelease[] = [];

      for (const m of mediaList) {
        if (!m || m.status !== 'NOT_YET_RELEASED') continue;
        if (!m.trailer || String(m.trailer.site || '').toLowerCase() !== 'youtube') continue;
        const trailerId = String(m.trailer.id || '').trim();
        if (!YT_ID_RE.test(trailerId)) continue;

        const poster = m.coverImage?.extraLarge || m.coverImage?.large || '';
        const title = String(m.title?.english || m.title?.romaji || '').trim();
        if (!poster || !title) continue;

        const relationEdges = Array.isArray(m.relations?.edges) ? m.relations.edges : [];
        const hasPrequel = relationEdges.some((e: any) => e?.relationType === 'PREQUEL');
        const relationPopularity = relationEdges.reduce((maxPop: number, e: any) => {
          const rt = e?.relationType;
          if (rt !== 'PREQUEL' && rt !== 'PARENT' && rt !== 'ALTERNATIVE') return maxPop;
          return Math.max(maxPop, Number(e?.node?.popularity || 0));
        }, 0);

        mapped.push({
          id: m.id,
          anilistId: Number(m.id),
          malId: m.idMal ? Number(m.idMal) : null,
          popularity: Number(m.popularity || 0),
          relationPopularity,
          title,
          romajiTitle: m.title?.romaji || undefined,
          format: m.format || 'TV',
          status: m.status,
          startDate: m.startDate || null,
          airingAt: m.nextAiringEpisode?.airingAt ? Number(m.nextAiringEpisode.airingAt) : null,
          season: m.season || null,
          seasonYear: m.seasonYear ? Number(m.seasonYear) : null,
          poster,
          banner: m.bannerImage || null,
          trailerId,
          trailerChannel: OFFICIAL_TRAILER_CHANNELS[trailerId] || undefined,
          studio: m.studios?.nodes?.[0]?.name || undefined,
          hasPrequel,
        });
      }

      if (mapped.length > 0) {
        try {
          if (typeof window !== 'undefined') {
            window.sessionStorage.setItem(
              CACHE_KEY,
              JSON.stringify({ updatedAt: Date.now(), items: mapped })
            );
          }
        } catch {}

        const normalized = normalizeAndSortUpcomingReleases(mapped, nowMs);
        if (normalized.length > 0) return normalized;
      }
    }
  } catch {
    // Graceful fallback below
  }

  return normalizeAndSortUpcomingReleases(VERIFIED_UPCOMING_SNAPSHOT, nowMs);
}
