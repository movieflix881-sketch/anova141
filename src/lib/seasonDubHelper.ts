import { getClientLanguageSpec, sortClientDubCategories } from '../services/animeProvider.js';
import { extractTitleMetadata } from './animeMatch';

const CATEGORY_TO_CANONICAL_LANG: Record<string, string> = {
  sub: 'japanese',
  englishDub: 'english',
  hindiDub: 'hindi',
  koreanDub: 'korean',
  tamilDub: 'tamil',
  teluguDub: 'telugu',
  malayalamDub: 'malayalam',
  kannadaDub: 'kannada',
  bengaliDub: 'bengali',
  marathiDub: 'marathi',
  spanishDub: 'spanish',
  portugueseDub: 'portuguese',
  frenchDub: 'french',
  germanDub: 'german',
  italianDub: 'italian',
  russianDub: 'russian',
  arabicDub: 'arabic',
  indonesianDub: 'indonesian',
  thaiDub: 'thai',
  vietnameseDub: 'vietnamese',
  multiAudio: 'multi',
  multiDub: 'multi',
};

export function categoryToCanonicalLang(category: string): string {
  if (!category) return 'unknown';
  if (CATEGORY_TO_CANONICAL_LANG[category]) {
    return CATEGORY_TO_CANONICAL_LANG[category];
  }
  const spec = getClientLanguageSpec(category);
  return spec?.lang || category.replace(/Dub$/i, '').toLowerCase() || 'unknown';
}

export function multiAudioServerSupportsLang(server: any, targetLang: string): boolean {
  if (!server || !targetLang || targetLang === 'unknown' || targetLang === 'multi') return false;
  const normTarget = targetLang.toLowerCase().trim();
  const langs: string[] = Array.isArray(server.audioLanguages) ? server.audioLanguages : [];
  if (langs.length > 0) {
    for (const rawL of langs) {
      const spec = getClientLanguageSpec(String(rawL || ''));
      const low = String(rawL || '').toLowerCase().trim();
      if (spec?.lang === normTarget || low === normTarget) {
        return true;
      }
      if (normTarget === 'bengali' && (low === 'bangla' || low === 'bn' || low === 'ben')) return true;
      if (normTarget === 'hindi' && (low === 'hi' || low === 'hin')) return true;
      if (normTarget === 'english' && (low === 'en' || low === 'eng')) return true;
    }
  }
  const labelText = [server.audioLabel, server.language, server.name]
    .filter((v) => typeof v === 'string')
    .join(' ')
    .toLowerCase();
  if (!labelText) return false;
  if (normTarget === 'bengali') return /\b(bengali|bangla)\b/i.test(labelText);
  return new RegExp(`\\b${normTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(labelText);
}

/**
 * Extracts canonical provider identity scope so servers from distinct providers
 * (e.g., anivexa:animesalt vs renime:animesalt, or anivault vs zanix) never deduplicate
 * each other even when resolving to the same embed/stream URL and audio language.
 */
export function getServerProviderScope(item: any): { root: string; scope: string } {
  const rawProv = String(item?.provider || item?.source || item?.railwaySource || '').trim().toLowerCase();
  if (!rawProv) return { root: '', scope: '' };
  const parts = rawProv.split(':').filter(Boolean);
  const root = parts[0] || '';
  if (root === 'ext' && parts.length >= 2) {
    return { root: `ext:${parts[1]}`, scope: parts.slice(0, 3).join(':') };
  }
  const scope = parts.length >= 2 && parts[1] ? `${parts[0]}:${parts[1]}` : root;
  return { root, scope };
}

/**
 * Provider-aware deduplication key combining provider identity, target URL (or server ID),
 * audio language, playback type, and audio track index.
 */
export function getProviderAwareServerDedupeKey(
  item: any,
  normalizeTargetUrlFn?: (srv: any) => string
): string {
  const { scope: provScope } = getServerProviderScope(item);
  const normTarget = normalizeTargetUrlFn
    ? normalizeTargetUrlFn(item)
    : String(item?.streamUrl || item?.embedUrl || item?.url || '').trim().replace(/\/+$/, '').toLowerCase();
  const normLang = String(item?.lang || item?.language || '').trim().toLowerCase();
  const normPlaybackType = String(item?.playbackType || item?.playbackMode || '').trim().toLowerCase();
  const normTrack =
    item?.audioTrack !== undefined && item?.audioTrack !== null
      ? String(item.audioTrack).trim().toLowerCase()
      : '';
  if (normTarget) {
    return `url::${provScope}::${normTarget}::${normLang}::${normPlaybackType}::${normTrack}`;
  }
  const normId = String(item?.id || '').trim().toLowerCase();
  const normProv = String(item?.provider || '').trim().toLowerCase();
  const normSrc = String(item?.railwaySource || '').trim().toLowerCase();
  const normName = String(item?.name || item?.serverName || item?.server || item?.label || '').trim().toLowerCase();
  return `id::${provScope}::${normId}::${normProv}::${normSrc}::${normName}::${normLang}::${normPlaybackType}::${normTrack}`;
}

/**
 * Merges partial/incomplete provider diagnostics cleanly across initial responses,
 * single-adapter backups (e.g. anivexa), and background retries without falsely
 * overwriting partial: true to false when any provider is still incomplete or timed out.
 */
export function mergeProviderCompletionState(
  prevState: any,
  nextState: any,
  options?: { isSingleAdapterBackup?: boolean; adapterId?: string }
): {
  partial: boolean;
  incompleteProviders: string[];
  providerStatus: Record<string, any> | undefined;
} {
  const prevStatus =
    prevState?.providerStatus && typeof prevState.providerStatus === 'object'
      ? prevState.providerStatus
      : {};
  const nextStatus =
    nextState?.providerStatus && typeof nextState.providerStatus === 'object'
      ? nextState.providerStatus
      : {};

  const isStatusComplete = (entry: any) => {
    const st = String(entry?.status || '').toLowerCase();
    return st === 'ok' || st === 'complete' || st === 'completed';
  };
  const isStatusIncomplete = (entry: any) => {
    const st = String(entry?.status || '').toLowerCase();
    return st === 'partial' || st === 'timeout' || st === 'error' || st === 'cooldown';
  };

  const mergedStatus: Record<string, any> = { ...prevStatus };
  for (const [k, v] of Object.entries(nextStatus)) {
    if (isStatusComplete(prevStatus[k]) && isStatusIncomplete(v)) {
      continue;
    }
    mergedStatus[k] = v;
  }

  const prevInc = Array.isArray(prevState?.incompleteProviders)
    ? prevState.incompleteProviders.map((p: any) => String(p || '').trim()).filter(Boolean)
    : [];
  const nextInc = Array.isArray(nextState?.incompleteProviders)
    ? nextState.incompleteProviders.map((p: any) => String(p || '').trim()).filter(Boolean)
    : [];

  let incompleteSet: Set<string>;
  if (options?.isSingleAdapterBackup) {
    incompleteSet = new Set(prevInc);
    const adapterKey = String(options.adapterId || 'anivexa').trim().toLowerCase();
    if (nextState && nextState.partial === false && nextInc.length === 0) {
      incompleteSet.delete(adapterKey);
    } else {
      for (const p of nextInc) incompleteSet.add(p);
    }
  } else if (nextState && (Array.isArray(nextState.incompleteProviders) || nextState.partial !== undefined)) {
    incompleteSet = new Set<string>(nextInc);
    // Keep any prior incomplete provider if nextState is older/empty or had no status for it when nextState is partial
    for (const [k, v] of Object.entries(mergedStatus)) {
      if (isStatusIncomplete(v) && !isStatusComplete(nextStatus[k])) {
        if (nextState.partial !== false || nextInc.includes(k)) {
          incompleteSet.add(k);
        }
      }
    }
  } else {
    incompleteSet = new Set(prevInc);
  }

  const incompleteProviders = Array.from(incompleteSet);
  const partial = options?.isSingleAdapterBackup
    ? Boolean(incompleteProviders.length > 0 || prevState?.partial || nextState?.partial)
    : Boolean(
        incompleteProviders.length > 0 ||
          (nextState && nextState.partial !== undefined ? nextState.partial : prevState?.partial)
      );

  return {
    partial,
    incompleteProviders,
    providerStatus: Object.keys(mergedStatus).length > 0 ? mergedStatus : undefined,
  };
}

const CLIENT_FRANCHISE_STOPWORDS = new Set([
  'the', 'of', 'no', 'wa', 'wo', 'ga', 'ni', 'de', 'to', 'and', 'or', 'in', 'on', 'at', 'for', 'by', 'with',
  'a', 'an', 'season', 'seasons', 'part', 'parts', 'cour', 'cours', 'arc', 'hen', 'tv', 'movie', 'film',
  'ova', 'ona', 'special', 'specials', 'final', 'next', 'generations', 'generation', 'chapter', 'chapters',
  'episode', 'episodes', 'ep', 'new', 'series', 'edition', 'version', '1st', '2nd', '3rd', '4th', '5th',
  'ii', 'iii', 'iv', 'vi', 'vii', 'viii', 'ix', 'x',
]);

const CLIENT_CROSSOVER_SPINOFF_RE =
  /(?:\b(?:spin[\s-]?off|chibi|junior\s+high|rock\s+lee|konoha\s+gakuen|gakuen|sd\b|collab|collaboration|manner\s+eizou|picture\s+drama|recaps?|pv\b|cm\b|teaser|trailer|commercial|promotional|preview|x\s+mlb)\b|[×x]\s*(?:ninku|toriko|mlb|pubg|shingeki|boruto|animegatari))/i;

function extractClientFranchiseTokens(rawTitle?: string | null): string[] {
  const clean = String(rawTitle || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  return clean
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !CLIENT_FRANCHISE_STOPWORDS.has(t) && !/^\d+$/.test(t));
}

export function isClientCrossoverOrSpinoffNoiseTitle(title?: string | null): boolean {
  const s = String(title || '').trim();
  if (!s) return false;
  return CLIENT_CROSSOVER_SPINOFF_RE.test(s);
}

export function sharesClientFranchiseAffinity(
  baseTitles: Array<string | null | undefined>,
  candidateTitles: Array<string | null | undefined>
): boolean {
  const cleanBases = baseTitles.map((t) => String(t || '').trim()).filter((t) => t.length >= 2);
  const cleanCands = candidateTitles.map((t) => String(t || '').trim()).filter((t) => t.length >= 2);
  if (cleanBases.length === 0 || cleanCands.length === 0) return true;

  const baseTokens = new Set<string>();
  const baseNorms: string[] = [];
  for (const bt of cleanBases) {
    for (const tok of extractClientFranchiseTokens(bt)) baseTokens.add(tok);
    const n = bt.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (n.length >= 3) baseNorms.push(n);
  }

  for (const ct of cleanCands) {
    const cNorm = ct.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cNorm.length >= 4 && baseNorms.some((bn) => bn.includes(cNorm) || cNorm.includes(bn))) {
      return true;
    }
    const candTokens = extractClientFranchiseTokens(ct);
    if (candTokens.some((tok) => baseTokens.has(tok))) {
      return true;
    }
  }
  return false;
}

export function isClientSeparateMainlineSeries(
  baseTitles: Array<string | null | undefined>,
  candidateTitles: Array<string | null | undefined>,
  opts?: { baseEpisodes?: number; candEpisodes?: number }
): boolean {
  const joinNorm = (arr: Array<string | null | undefined>) =>
    arr.map((t) => String(t || '').toLowerCase().trim()).filter(Boolean).join(' | ');
  const baseJoined = joinNorm(baseTitles);
  const candJoined = joinNorm(candidateTitles);
  if (!baseJoined || !candJoined) return false;

  if (candidateTitles.some((t) => isClientCrossoverOrSpinoffNoiseTitle(t))) {
    return true;
  }

  const hasBorutoBase = /\bboruto\b|next\s+generations/i.test(baseJoined);
  const hasBorutoCand = /\bboruto\b|next\s+generations/i.test(candJoined);
  if (hasBorutoBase !== hasBorutoCand) return true;

  const hasShippudenBase = /\bshipp?u+den\b/i.test(baseJoined);
  const hasShippudenCand = /\bshipp?u+den\b/i.test(candJoined);
  if (hasShippudenBase !== hasShippudenCand) return true;

  const candHasSeasonOrPart =
    /\b(?:season\s*\d+|part\s*\d+|cour\s*\d+|\d+(?:st|nd|rd|th)\s+season|final\s+season)\b/i.test(candJoined);
  if (
    !candHasSeasonOrPart &&
    opts?.baseEpisodes &&
    opts.baseEpisodes >= 100 &&
    opts?.candEpisodes &&
    opts.candEpisodes >= 100
  ) {
    return true;
  }

  return false;
}

/**
 * Derive a reliable canonical season number (>= 1) on the client from explicit route/anime hints,
 * anime titles, and the Watch Order / seasons relation list so backend queries never default a sequel to Season 1.
 */
export function deriveClientSeasonNumber(input: {
  explicitSeason?: number | string | null;
  titles?: Array<string | null | undefined>;
  seasons?: any[];
  currentId?: string | number | null;
  currentAnilistId?: number | null;
  currentMalId?: number | null;
  currentFormat?: string | null;
}): number | undefined {
  if (input.explicitSeason !== undefined && input.explicitSeason !== null) {
    const n = Number(input.explicitSeason);
    if (Number.isFinite(n) && n >= 1 && n <= 50) {
      return Math.trunc(n);
    }
  }

  let bestFromTitle = 1;
  for (const t of input.titles || []) {
    if (typeof t !== 'string' || !t.trim()) continue;
    const meta = extractTitleMetadata(t);
    const extracted = meta.season && meta.season >= 1 && meta.season <= 30 ? meta.season : 1;
    if (extracted > bestFromTitle) {
      bestFromTitle = extracted;
    }
  }
  if (bestFromTitle > 1) {
    return bestFromTitle;
  }

  const fmtUpper = String(input.currentFormat || '').trim().toUpperCase();
  if (fmtUpper.includes('MOVIE')) return 1;

  const list = Array.isArray(input.seasons) ? input.seasons : [];
  if (list.length > 0) {
    const curIdStr = input.currentId ? String(input.currentId).trim() : '';
    const baseTitles = (input.titles || []).filter((t): t is string => typeof t === 'string' && Boolean(t.trim()));
    const tvSeriesOnly = list.filter((s: any) => {
      if (!s || typeof s !== 'object') return false;
      if (s.isSeparateSeries || s.isInternalSeasonHub) return false;
      const fmt = String(s.format || s.type || '').toUpperCase();
      if (fmt === 'MOVIE' || fmt === 'SPECIAL' || fmt === 'MUSIC' || fmt === 'OVA') return false;
      const rel = String(s.relationType || s.relation || '').toUpperCase();
      if (rel === 'SIDE_STORY' || rel === 'SPIN_OFF' || rel === 'ALTERNATIVE' || rel === 'SUMMARY' || rel === 'CHARACTER' || rel === 'ADAPTATION' || rel === 'OTHER') return false;
      const sTitles = [s.title, s.englishTitle, s.romajiTitle].filter(Boolean);
      if (baseTitles.length > 0 && sTitles.length > 0) {
        if (!sharesClientFranchiseAffinity(baseTitles, sTitles)) return false;
        if (isClientSeparateMainlineSeries(baseTitles, sTitles, { candEpisodes: Number(s.episodes) || undefined })) return false;
      }
      return true;
    });

    const curIdx = tvSeriesOnly.findIndex((s: any) => {
      if (s.isCurrentViewing === true) return true;
      if (input.currentAnilistId && Number(s.anilistId ?? s.al_id ?? s.id) === Number(input.currentAnilistId)) return true;
      if (input.currentMalId && Number(s.malId ?? s.mal_id) === Number(input.currentMalId)) return true;
      if (curIdStr && String(s.id || '').trim() === curIdStr) return true;
      return false;
    });

    const prequelEntries = tvSeriesOnly.filter(
      (s: any) => String(s.relationType || s.relation || '').toUpperCase() === 'PREQUEL'
    );

    if (curIdx > 0) {
      return Math.min(50, curIdx + 1);
    }
    if (curIdx === 0 && prequelEntries.length === 0) {
      return 1;
    }

    if (prequelEntries.length > 0) {
      return Math.min(50, prequelEntries.length + 1);
    }
  }

  return undefined;
}

export interface ValidSeasonOption {
  targetId: string;
  anilistId?: number;
  malId?: number;
  title: string;
  format?: string;
  type?: string;
  episodes?: number;
  poster?: string;
  banner?: string;
  year?: number;
  seasonNumber: number;
  label: string;
  episodeStart?: number;
  episodeEnd?: number;
  isInternalSeasonHub?: boolean;
  provider?: string;
  providerSlug?: string;
}

const EXCLUDED_SEASON_FORMATS = new Set([
  'MOVIE',
  'SPECIAL',
  'OVA',
  'MUSIC',
  'MANGA',
  'NOVEL',
  'ONE_SHOT',
]);

const EXCLUDED_SEASON_RELATIONS = new Set([
  'SIDE_STORY',
  'SPIN_OFF',
  'ALTERNATIVE',
  'SUMMARY',
  'CHARACTER',
  'ADAPTATION',
  'COMPILATION',
  'CONTAINS',
  'OTHER',
  'SOURCE',
]);

function toPositiveIdNum(val: unknown): number | undefined {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : undefined;
}

function isPlaceholderSeasonTitle(title: unknown): boolean {
  const s = String(title || '').trim().toLowerCase();
  return (
    !s ||
    s === 'related entry' ||
    s === 'unknown' ||
    s === 'loading...' ||
    s === 'loading anime...' ||
    /^anime\s*#?\s*\d+$/i.test(s)
  );
}

/**
 * Builds an ordered, deduplicated list of verified TV/series seasons for the compact
 * Season Selector in Watch and Detail pages. Excludes Movies, OVAs, Specials,
 * cross-series sequels (Naruto <-> Shippuden <-> Boruto), and non-mainline relations,
 * while supporting single-season TV shows and multi-season provider hubs (e.g. One Piece S1/S20).
 */
export function buildValidSeasonList(
  currentAnime: any,
  seasons: any[],
  routeId?: string | null
): ValidSeasonOption[] {
  const curFmt = String(currentAnime?.format || currentAnime?.type || '').trim().toUpperCase();
  if (EXCLUDED_SEASON_FORMATS.has(curFmt)) {
    return [];
  }

  const baseTitles = [
    currentAnime?.title,
    currentAnime?.englishTitle,
    currentAnime?.romajiTitle,
    currentAnime?.japaneseTitle,
    ...(Array.isArray(currentAnime?.alternateTitles) ? currentAnime.alternateTitles : []),
  ].filter((t): t is string => typeof t === 'string' && !isPlaceholderSeasonTitle(t));
  const baseEpCount = toPositiveIdNum(
    currentAnime?.episodes?.eps ?? currentAnime?.episodes?.sub ?? currentAnime?.episodes ?? currentAnime?.totalEpisodes
  );

  // 1. Prefer verified internal season hub entries (e.g., WAW/ReNime Naruto S1-S5, Shippuden S1-S16, One Piece S1 & S20, AoT S1-S4)
  const rawHubEntries = Array.isArray(seasons)
    ? seasons.filter((s: any) => s && typeof s === 'object' && s.isInternalSeasonHub === true && Number(s.seasonNumber) >= 1)
    : [];
  if (rawHubEntries.length > 0) {
    const bySeasonNum = new Map<number, ValidSeasonOption>();
    for (const hs of rawHubEntries) {
      const sNum = Math.trunc(Number(hs.seasonNumber));
      if (!Number.isFinite(sNum) || sNum < 1 || sNum > 50 || bySeasonNum.has(sNum)) continue;
      const alId = toPositiveIdNum(hs.anilistId ?? hs.al_id ?? currentAnime?.anilistId ?? currentAnime?.al_id);
      const malId = toPositiveIdNum(hs.malId ?? hs.mal_id ?? currentAnime?.malId ?? currentAnime?.mal_id);
      const targetId = String(hs.id || alId || currentAnime?.id || routeId || '').trim();
      if (!targetId) continue;
      const epCount = toPositiveIdNum(hs.episodes ?? hs.totalEpisodes);
      const yrRaw = Number(hs.season_year ?? hs.year ?? currentAnime?.season_year ?? currentAnime?.year);
      const year = Number.isFinite(yrRaw) && yrRaw >= 1960 && yrRaw <= 2100 ? Math.trunc(yrRaw) : undefined;
      bySeasonNum.set(sNum, {
        targetId,
        anilistId: alId,
        malId,
        title: String(hs.title || (sNum === 1 ? currentAnime?.title || `Season 1` : `${currentAnime?.title || 'Anime'} — Season ${sNum}`)).trim(),
        format: String(hs.format || 'TV').toUpperCase(),
        type: String(hs.type || 'TV'),
        episodes: epCount,
        poster: (typeof hs.poster === 'string' && hs.poster) ? hs.poster : (typeof currentAnime?.poster === 'string' ? currentAnime.poster : undefined),
        banner: (typeof hs.banner === 'string' && hs.banner) ? hs.banner : (typeof currentAnime?.banner === 'string' ? currentAnime.banner : undefined),
        year,
        seasonNumber: sNum,
        label: `Season ${sNum}`,
        episodeStart: toPositiveIdNum(hs.episodeStart),
        episodeEnd: toPositiveIdNum(hs.episodeEnd),
        isInternalSeasonHub: true,
        provider: typeof hs.provider === 'string' ? hs.provider : undefined,
        providerSlug: typeof hs.providerSlug === 'string' ? hs.providerSlug : undefined,
      });
    }
    const sortedHub = Array.from(bySeasonNum.values()).sort((a, b) => a.seasonNumber - b.seasonNumber);
    if (sortedHub.length > 0) {
      if (sortedHub.length === 1 && baseEpCount && baseEpCount > 0 && (!sortedHub[0].episodes || baseEpCount > sortedHub[0].episodes)) {
        sortedHub[0].episodes = baseEpCount;
      }
      return sortedHub;
    }
  }

  interface InternalSeasonCandidate extends ValidSeasonOption {
    relRank: number;
    sortOrderTitleSeason: number;
  }

  const normalizedMap = new Map<string, InternalSeasonCandidate>();
  const seenMalIds = new Set<number>();
  const seenAlIds = new Set<number>();
  const seenTitles = new Set<string>();

  const registerEntry = (raw: any, isCurrentBase: boolean) => {
    if (!raw || typeof raw !== 'object') return;
    if (!isCurrentBase && raw.isSeparateSeries) return;
    const fmt = String(raw.format || raw.type || '').trim().toUpperCase();
    if (fmt && EXCLUDED_SEASON_FORMATS.has(fmt)) return;
    const rel = String(raw.relationType || raw.relation || '').trim().toUpperCase();
    if (!isCurrentBase && rel && EXCLUDED_SEASON_RELATIONS.has(rel)) return;

    const title = String(raw.title || raw.englishTitle || raw.romajiTitle || '').trim();
    if (isPlaceholderSeasonTitle(title)) return;
    if (!isCurrentBase && isClientCrossoverOrSpinoffNoiseTitle(title)) {
      return;
    }
    const status = String(raw.status || '').trim().toUpperCase();
    if (!isCurrentBase && status === 'NOT_YET_RELEASED') return;

    const candTitles = [title, raw.englishTitle, raw.romajiTitle, raw.nativeTitle].filter(
      (t): t is string => typeof t === 'string' && !isPlaceholderSeasonTitle(t)
    );
    const epsRaw = Number(raw.episodes?.eps ?? raw.episodes?.sub ?? raw.episodes ?? raw.totalEpisodes);
    const episodes = Number.isFinite(epsRaw) && epsRaw > 0 ? Math.trunc(epsRaw) : undefined;
    if (!isCurrentBase && baseTitles.length > 0) {
      const isDirectSeqOrPreq = rel === 'SEQUEL' || rel === 'PREQUEL' || rel === 'PARENT';
      const hasArcOrSeasonSubtitle = /\b(?:arc|season|part|cour|hen|tv|final)\b/i.test(title);
      if (!sharesClientFranchiseAffinity(baseTitles, candTitles) && !(isDirectSeqOrPreq && hasArcOrSeasonSubtitle)) return;
      if (isClientSeparateMainlineSeries(baseTitles, candTitles, { baseEpisodes: baseEpCount, candEpisodes: episodes })) return;
    }

    const alId = toPositiveIdNum(raw.anilistId ?? raw.al_id ?? (/^\d+$/.test(String(raw.id || '')) && raw.source !== 'anivault-mal' ? raw.id : undefined));
    const malId = toPositiveIdNum(raw.malId ?? raw.mal_id);
    const targetId = String(alId || raw.id || malId || (isCurrentBase ? routeId || '' : '')).trim();
    if (!targetId) return;

    if (alId && seenAlIds.has(alId)) return;
    if (malId && seenMalIds.has(malId)) return;
    const normTitleKey = title.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (normTitleKey && seenTitles.has(normTitleKey)) return;

    const yearRaw = Number(raw.season_year ?? raw.year ?? raw.releaseYear ?? raw.released);
    const year = Number.isFinite(yearRaw) && yearRaw >= 1960 && yearRaw <= 2100 ? Math.trunc(yearRaw) : undefined;
    if (!isCurrentBase && (fmt === 'ONA' || fmt === 'TV_SHORT') && episodes !== undefined && episodes <= 3) {
      return;
    }
    if (!isCurrentBase && rel === 'SEQUEL' && !episodes && !year && status !== 'RELEASING' && status !== 'FINISHED') {
      return;
    }

    if (alId) seenAlIds.add(alId);
    if (malId) seenMalIds.add(malId);
    if (normTitleKey) seenTitles.add(normTitleKey);
    const meta = extractTitleMetadata(title);
    const relRank = isCurrentBase
      ? 0
      : rel === 'PREQUEL' || rel === 'PARENT'
      ? -1
      : 1;

    normalizedMap.set(targetId, {
      targetId,
      anilistId: alId,
      malId,
      title,
      format: fmt || 'TV',
      type: String(raw.type || 'TV'),
      episodes,
      poster: typeof raw.poster === 'string' ? raw.poster : undefined,
      banner: typeof raw.banner === 'string' ? raw.banner : undefined,
      year,
      seasonNumber: 1,
      label: 'Season 1',
      relRank,
      sortOrderTitleSeason: meta.season && meta.season >= 1 ? meta.season : 0,
    });
  };

  if (currentAnime) {
    registerEntry(currentAnime, true);
  }
  if (Array.isArray(seasons)) {
    for (const s of seasons) {
      registerEntry(s, false);
    }
  }

  const list = Array.from(normalizedMap.values());
  if (list.length === 0) {
    return [];
  }

  list.sort((a, b) => {
    if (a.year && b.year && a.year !== b.year) {
      return a.year - b.year;
    }
    if (a.relRank !== b.relRank) {
      return a.relRank - b.relRank;
    }
    if (a.sortOrderTitleSeason && b.sortOrderTitleSeason && a.sortOrderTitleSeason !== b.sortOrderTitleSeason) {
      return a.sortOrderTitleSeason - b.sortOrderTitleSeason;
    }
    const idA = a.anilistId || a.malId || Number.MAX_SAFE_INTEGER;
    const idB = b.anilistId || b.malId || Number.MAX_SAFE_INTEGER;
    if (idA !== idB) {
      return idA - idB;
    }
    return a.title.localeCompare(b.title);
  });

  return list.map((item, idx) => ({
    targetId: item.targetId,
    anilistId: item.anilistId,
    malId: item.malId,
    title: item.title,
    format: item.format,
    type: item.type,
    episodes: item.episodes,
    poster: item.poster,
    banner: item.banner,
    year: item.year,
    seasonNumber: idx + 1,
    label: `Season ${idx + 1}`,
  }));
}

export interface LanguageSelectionResult {
  chosen: any | null;
  pool: any[];
  matchedCategory: string | null;
  preferredLangOverride?: string;
  usedAlternateDub: boolean;
  shouldFallbackToSub: boolean;
  subPool: any[];
}

/**
 * Pure server selection resolver shared across Watch page state transitions and verification tests.
 * Ensures:
 *  - Preferred Dub category (e.g., hindiDub, bengaliDub) matches direct category OR Multi-Audio tracks containing that language OR matching embeds.
 *  - Never leaves a dead error if Dub is unavailable in the new season/episode while Sub exists.
 */
export function selectServerForAudioAndCategory(input: {
  categories: Record<string, any[]>;
  audio: 'sub' | 'dub' | 'raw';
  targetCategory: string;
  preferredServerName?: string;
}): LanguageSelectionResult {
  const cats = input.categories || {};
  const prefName = String(input.preferredServerName || '').trim().toLowerCase();
  const pickByNameOrFirst = (list: any[]) => {
    if (!Array.isArray(list) || list.length === 0) return null;
    if (prefName) {
      const exact = list.find((s: any) => String(s?.name || '').trim().toLowerCase() === prefName);
      if (exact) return exact;
    }
    return list[0];
  };

  const embedSubOnly = Array.isArray(cats.embed)
    ? cats.embed.filter(
        (s: any) =>
          s?.type === 'sub' ||
          s?.lang === 'japanese' ||
          (!s?.type && (!s?.lang || s?.lang === 'unknown' || s?.lang === 'japanese'))
      )
    : [];
  const subPool = [
    ...(Array.isArray(cats.sub) ? cats.sub : []),
    ...embedSubOnly,
  ];

  if (input.audio === 'raw') {
    const rawList = Array.isArray(cats.raw) ? cats.raw : [];
    return {
      chosen: pickByNameOrFirst(rawList),
      pool: rawList,
      matchedCategory: rawList.length > 0 ? 'raw' : null,
      usedAlternateDub: false,
      shouldFallbackToSub: false,
      subPool,
    };
  }

  if (input.audio === 'sub' || input.targetCategory === 'sub') {
    const chosen = pickByNameOrFirst(subPool);
    return {
      chosen,
      pool: subPool,
      matchedCategory: chosen ? 'sub' : null,
      usedAlternateDub: false,
      shouldFallbackToSub: false,
      subPool,
    };
  }

  const targetCat = input.targetCategory || 'englishDub';
  const targetLang = categoryToCanonicalLang(targetCat);

  // 1. Direct category match (e.g., cats.hindiDub, cats.bengaliDub, cats.englishDub, cats.multiAudio)
  const directList = Array.isArray(cats[targetCat]) ? cats[targetCat] : [];
  if (directList.length > 0) {
    return {
      chosen: pickByNameOrFirst(directList),
      pool: directList,
      matchedCategory: targetCat,
      preferredLangOverride: targetLang !== 'unknown' ? targetLang : undefined,
      usedAlternateDub: false,
      shouldFallbackToSub: false,
      subPool,
    };
  }

  // 2. Multi-Audio stream carrying the user's desired dub language (e.g., Multi-Audio [Hindi, English, Japanese])
  if (targetLang !== 'unknown' && targetLang !== 'multi') {
    const multiMatching = (Array.isArray(cats.multiAudio) ? cats.multiAudio : []).filter((s: any) =>
      multiAudioServerSupportsLang(s, targetLang)
    );
    if (multiMatching.length > 0) {
      return {
        chosen: pickByNameOrFirst(multiMatching),
        pool: multiMatching,
        matchedCategory: 'multiAudio',
        preferredLangOverride: targetLang,
        usedAlternateDub: false,
        shouldFallbackToSub: false,
        subPool,
      };
    }

    // 3. Embed server explicitly labeled with target language (e.g., Desidub/Hindi iframe)
    const embedMatching = (Array.isArray(cats.embed) ? cats.embed : []).filter((s: any) => {
      const sLang = String(s?.lang || '').toLowerCase().trim();
      return sLang === targetLang || multiAudioServerSupportsLang(s, targetLang);
    });
    if (embedMatching.length > 0) {
      return {
        chosen: pickByNameOrFirst(embedMatching),
        pool: embedMatching,
        matchedCategory: 'embed',
        preferredLangOverride: targetLang,
        usedAlternateDub: false,
        shouldFallbackToSub: false,
        subPool,
      };
    }
  }

  // 4. Fallback to other available Dub categories in this season/episode
  const sortedDubCats = sortClientDubCategories(
    Object.keys(cats).filter(
      (k) => k !== 'sub' && k !== 'raw' && k !== 'embed' && k !== 'hls' && Array.isArray(cats[k]) && cats[k].length > 0
    )
  );
  const dynamicDubFallback = sortedDubCats.flatMap((k: string) => cats[k] || []);
  const embedDubOnly = Array.isArray(cats.embed)
    ? cats.embed.filter(
        (s: any) =>
          s?.type === 'dub' ||
          (Boolean(s?.lang) && s.lang !== 'japanese' && s.lang !== 'unknown')
      )
    : [];
  const dubFallbackPool = dynamicDubFallback.length > 0 ? dynamicDubFallback : embedDubOnly;

  if (dubFallbackPool.length > 0) {
    return {
      chosen: pickByNameOrFirst(dubFallbackPool),
      pool: dubFallbackPool,
      matchedCategory: sortedDubCats[0] || 'embed',
      usedAlternateDub: true,
      shouldFallbackToSub: false,
      subPool,
    };
  }

  // 5. Clean Sub fallback when the current season/episode has zero dubs but valid Sub sources exist
  return {
    chosen: null,
    pool: [],
    matchedCategory: null,
    usedAlternateDub: false,
    shouldFallbackToSub: subPool.length > 0,
    subPool,
  };
}
