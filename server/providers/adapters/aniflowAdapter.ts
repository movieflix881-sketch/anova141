import { performance } from 'perf_hooks';
import {
  parseHlsAudioTracksFromM3u8,
  type AdapterHealthCheckResult,
  type ParsedHlsAudioTrack,
} from './types.ts';
import {
  isAdapterEnabled,
  recordAdapterFailure,
  recordAdapterSuccess,
  updateAdapterBaseUrl,
} from './telemetry.ts';
import { getCache, setCache } from '../../cache.ts';
import {
  normalizeAnimeFormat,
  titlesMatchAny,
} from '../../anivault/titleMatch.ts';
import {
  detectLanguageFromSignals,
  getSpecForLangOrCategory,
} from '../../anivault/languageUtils.ts';
import { buildLocalHlsProxyUrl } from '../../core/hlsProxyUrl.ts';
import { validateExternalHttpUrl, validateExternalHttpUrlSync } from '../../core/urlSecurity.ts';

// ==========================================
// ANIFLOW PROVIDER ADAPTER
// Upstream: https://aniflow.anova.cc.cd/api/play?anilistId=<id>&episode=<ep>&sources=true
// Fully integrated into native AnOvA Categorized Servers, Resolve Stream, Details, Episodes & Cards.
// ==========================================

export const ANIFLOW_DEFAULT_BASE_URL = 'https://aniflow.anova.cc.cd';

export function resolveAniFlowUrl(): {
  url: string;
  configured: boolean;
  source: 'env' | 'default';
} {
  const envUrl = (process.env.ANIFLOW_API_URL || '').trim().replace(/\/+$/, '');
  const candidate = envUrl || ANIFLOW_DEFAULT_BASE_URL;
  const check = validateExternalHttpUrlSync(candidate);
  const effectiveUrl = check.ok ? candidate : ANIFLOW_DEFAULT_BASE_URL;
  const source: 'env' | 'default' = envUrl && check.ok ? 'env' : 'default';
  updateAdapterBaseUrl('aniflow', effectiveUrl, {
    configured: true,
    configSource: source,
    docsUrl: effectiveUrl,
  });
  return { url: effectiveUrl, configured: true, source };
}

export interface AniFlowSubtitleTrack {
  url: string;
  rawUrl?: string;
  lang: string;
  label: string;
  default?: boolean;
}

export interface AniFlowEmbeddedAudioTrack {
  id: number;
  providerTrackId: string;
  name: string;
  label: string;
  lang: string;
  isDefault: boolean;
}

export interface AniFlowDiscoveredServer {
  id: string;
  aniflowServerId: string;
  name: string;
  category: string; // 'sub' | 'englishDub' | 'hindiDub' | ... | 'multiAudio' | 'raw' | 'embed' | 'unknownAudio'
  provider: string; // `aniflow:${source.id}`
  railwaySource: 'aniflow';
  railwayServerName: string;
  type: 'sub' | 'dub' | 'raw';
  lang: string;
  detectedLanguage: string;
  audioLang?: string;
  audioLanguage?: string;
  audioLabel?: string;
  playbackType: 'hls' | 'iframe' | 'mp4';
  isAv: boolean;
  status: 'ready';
  tag: string;
  streamUrl: string;
  rawHlsUrl?: string | null;
  embedUrl?: string | null;
  audioLanguages: string[];
  audioLanguagesVerified: boolean;
  isMultiAudio: boolean;
  multilingual: boolean;
  embeddedAudioTracks: AniFlowEmbeddedAudioTrack[];
  subtitles: AniFlowSubtitleTrack[];
  quality?: string;
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
}

export interface AniFlowDiscoveryResult {
  connected: boolean;
  ok: boolean;
  partial?: boolean;
  anilistId: number | null;
  malId: number | null;
  animeTitle: string;
  format?: string;
  episode: number;
  season: number | null;
  items: AniFlowDiscoveredServer[];
  hasSub: boolean;
  hasDub: boolean;
  hasRaw: boolean;
  hasMultiAudio: boolean;
  verifiedAudioLanguages: string[];
  status?: number;
  error?: string;
}

export interface AniFlowResolvedStream {
  ok: boolean;
  unavailable?: boolean;
  serverId?: string;
  streamUrl?: string;
  m3u8?: string | null;
  mp4?: string | null;
  embedUrl?: string | null;
  playbackMode?: 'hls' | 'mp4' | 'iframe';
  serverName?: string;
  provider?: string;
  detectedLanguage?: string;
  audioMode?: 'sub' | 'dub' | 'raw';
  audioLanguages?: string[];
  audioLanguagesVerified?: boolean;
  multilingual?: boolean;
  embeddedAudioTracks?: AniFlowEmbeddedAudioTrack[];
  audioTracks?: AniFlowEmbeddedAudioTrack[];
  subtitles?: AniFlowSubtitleTrack[];
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  quality?: string;
  error?: string;
}

export interface AniFlowCachedAvailability {
  anilistId: number;
  updatedAt: number;
  hasSub: boolean;
  hasDub: boolean;
  hasMultiAudio: boolean;
  hasRaw: boolean;
  availableDubs: string[]; // category keys e.g. 'englishDub', 'hindiDub', 'multiAudio'
  dubLanguages: string[];  // canonical lang names e.g. 'english', 'hindi'
  episodes: Record<number, {
    hasSub: boolean;
    hasDub: boolean;
    hasMultiAudio: boolean;
    hasRaw: boolean;
    availableDubs: string[];
  }>;
}

const aniFlowAvailabilityIndex = new Map<number, AniFlowCachedAvailability>();
const aniFlowInFlightPlays = new Map<string, Promise<{ ok: boolean; status: number; data: any | null; latencyMs: number; error?: string }>>();

export function getCachedAniFlowAvailabilityForAniList(anilistId?: number | null): AniFlowCachedAvailability | null {
  const idNum = Number(anilistId);
  if (!Number.isFinite(idNum) || idNum <= 0) return null;
  const entry = aniFlowAvailabilityIndex.get(Math.trunc(idNum));
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > 30 * 60 * 1000) return null;
  return entry;
}

export function getCachedAniFlowEpisodeFlags(
  anilistId?: number | null,
  ep?: number | null
): { hasSub?: boolean; hasDub?: boolean; hasMultiAudio?: boolean; hasRaw?: boolean } | null {
  const avail = getCachedAniFlowAvailabilityForAniList(anilistId);
  if (!avail) return null;
  const epNum = Math.max(1, Math.trunc(Number(ep) || 1));
  const epEntry = avail.episodes[epNum];
  if (epEntry) {
    return {
      hasSub: epEntry.hasSub,
      hasDub: epEntry.hasDub,
      hasMultiAudio: epEntry.hasMultiAudio,
      hasRaw: epEntry.hasRaw,
    };
  }
  return null;
}

function recordAniFlowAvailability(
  anilistId: number,
  episode: number,
  items: AniFlowDiscoveredServer[]
): void {
  if (!Number.isFinite(anilistId) || anilistId <= 0) return;
  const al = Math.trunc(anilistId);
  const ep = Math.max(1, Math.trunc(episode));

  const epHasSub = items.some((s) => s.category === 'sub');
  const epHasRaw = items.some((s) => s.category === 'raw');
  const epHasMulti = items.some((s) => s.category === 'multiAudio' && s.audioLanguagesVerified);
  const epDubCats = Array.from(
    new Set(
      items
        .filter((s) => s.category !== 'sub' && s.category !== 'raw' && s.category !== 'embed' && s.category !== 'unknownAudio')
        .map((s) => s.category)
    )
  );
  const epDubLangs = new Set<string>();
  let epHasDub = epDubCats.some((c) => c !== 'multiAudio');
  for (const srv of items) {
    if (srv.category === 'multiAudio' && srv.audioLanguagesVerified) {
      for (const l of srv.audioLanguages) {
        if (l && l !== 'japanese' && l !== 'unknown' && l !== 'multi') {
          epDubLangs.add(l);
          epHasDub = true;
          const sp = getSpecForLangOrCategory(l);
          if (sp.category && !epDubCats.includes(sp.category)) {
            epDubCats.push(sp.category);
          }
        }
      }
    } else if (srv.type === 'dub' && srv.lang && srv.lang !== 'unknown' && srv.lang !== 'multi' && srv.lang !== 'japanese') {
      epDubLangs.add(srv.lang);
      epHasDub = true;
    }
  }

  const prev = aniFlowAvailabilityIndex.get(al);
  const mergedDubCats = Array.from(new Set([...(prev?.availableDubs || []), ...epDubCats]));
  const mergedDubLangs = Array.from(new Set([...(prev?.dubLanguages || []), ...Array.from(epDubLangs)]));

  aniFlowAvailabilityIndex.set(al, {
    anilistId: al,
    updatedAt: Date.now(),
    hasSub: Boolean(prev?.hasSub || epHasSub),
    hasDub: Boolean(prev?.hasDub || epHasDub),
    hasMultiAudio: Boolean(prev?.hasMultiAudio || epHasMulti),
    hasRaw: Boolean(prev?.hasRaw || epHasRaw),
    availableDubs: mergedDubCats,
    dubLanguages: mergedDubLangs,
    episodes: {
      ...(prev?.episodes || {}),
      [ep]: {
        hasSub: epHasSub,
        hasDub: epHasDub,
        hasMultiAudio: epHasMulti,
        hasRaw: epHasRaw,
        availableDubs: epDubCats,
      },
    },
  });

  if (aniFlowAvailabilityIndex.size > 1500) {
    const oldestKey = aniFlowAvailabilityIndex.keys().next().value;
    if (oldestKey !== undefined) aniFlowAvailabilityIndex.delete(oldestKey);
  }
}

export function enrichCardsWithAniFlowAvailability<T extends Record<string, any>>(cards: T[]): T[] {
  if (!Array.isArray(cards) || cards.length === 0) return cards;
  return cards.map((card) => {
    if (!card || typeof card !== 'object') return card;
    const alId = Number(card.anilistId ?? card.al_id ?? (!card.malId && card.source !== 'anivault-mal' ? card.id : 0));
    const avail = getCachedAniFlowAvailabilityForAniList(alId);
    if (!avail) return card;

    const existingDubs: string[] = Array.isArray(card.availableDubs) ? card.availableDubs : [];
    const mergedDubs = Array.from(new Set([...existingDubs, ...avail.availableDubs]));
    const nextSub = avail.hasSub ? true : card.subAvailable;
    const nextDub = avail.hasDub ? true : card.dubAvailable;
    const nextHindi = avail.dubLanguages.includes('hindi') ? true : card.hindiAvailable;
    const nextKorean = avail.dubLanguages.includes('korean') ? true : card.koreanAvailable;

    let nextLang = card.language;
    if (!nextLang || nextLang === 'SUB') {
      if (avail.hasMultiAudio) nextLang = 'Multi-Audio';
      else if (nextHindi) nextLang = 'Hindi';
      else if (nextSub && nextDub) nextLang = 'SUB / DUB';
      else if (nextDub && !nextSub) nextLang = 'DUB';
      else if (nextSub) nextLang = 'SUB';
    }

    return {
      ...card,
      subAvailable: nextSub,
      dubAvailable: nextDub,
      hindiAvailable: nextHindi,
      koreanAvailable: nextKorean,
      availableDubs: mergedDubs.length > 0 ? mergedDubs : card.availableDubs,
      language: nextLang,
    };
  });
}

/**
 * Strict season comparison:
 * - Never treats Season 0 (Specials/OVAs) and Season 1+ as interchangeable.
 * - If upstream returns explicit season > 0, requires exact equality when requested > 0.
 * - If upstream omits season, allows Season 1 OR Season 2+ ONLY when canonical AniList ID matched.
 */
export function aniFlowSeasonMatches(
  requestedSeason: unknown,
  sourceSeason: unknown,
  opts: { canonicalIdMatched?: boolean } = {}
): boolean {
  const hasReq = requestedSeason !== undefined && requestedSeason !== null && String(requestedSeason).trim() !== '';
  const hasSrc = sourceSeason !== undefined && sourceSeason !== null && String(sourceSeason).trim() !== '';
  const req = hasReq ? Number(requestedSeason) : NaN;
  const src = hasSrc ? Number(sourceSeason) : NaN;

  if (!Number.isFinite(req) || req < 0) {
    // Caller did not specify a season filter
    return true;
  }

  // Never allow Season 0 <-> Season 1+ cross-contamination
  if (req === 0) {
    return !Number.isFinite(src) || src === 0;
  }
  if (hasSrc && Number.isFinite(src) && src === 0 && req >= 1) {
    return false;
  }

  if (Number.isFinite(src) && src > 0) {
    return Math.trunc(src) === Math.trunc(req);
  }

  // Upstream omitted season (common for AniList entries with per-season AniList IDs like 145064 JJK S2)
  if (Math.trunc(req) === 1) return true;
  return Boolean(opts.canonicalIdMatched);
}

/**
 * Strict format comparison:
 * - Allows Movie <-> Movie when requested format is MOVIE.
 * - Never mixes MOVIE with TV/ONA/OVA/SPECIAL.
 */
export function aniFlowFormatMatches(requestedFormat?: unknown, sourceFormat?: unknown): boolean {
  const reqFmt = normalizeAnimeFormat(requestedFormat ? String(requestedFormat) : undefined);
  const srcFmt = normalizeAnimeFormat(sourceFormat ? String(sourceFormat) : undefined);
  if (!reqFmt || !srcFmt) return true;
  if (reqFmt === 'MOVIE' || srcFmt === 'MOVIE') {
    return reqFmt === srcFmt;
  }
  return true;
}

function sanitizeAniFlowSubtitles(
  rawSubs: any,
  baseUrl: string
): AniFlowSubtitleTrack[] {
  if (!Array.isArray(rawSubs)) return [];
  const out: AniFlowSubtitleTrack[] = [];
  const seen = new Set<string>();
  for (const s of rawSubs) {
    if (!s || typeof s !== 'object') continue;
    const rawCandidate = String(s.url || s.direct_url || s.src || s.file || '').trim();
    if (!rawCandidate) continue;
    let absUrl = '';
    try {
      absUrl = new URL(rawCandidate, baseUrl).toString();
    } catch {
      continue;
    }
    const check = validateExternalHttpUrlSync(absUrl);
    if (!check.ok) continue;

    const lowUrl = absUrl.toLowerCase();
    if (/thumbnails?\.vtt|\/preview\/|sprite/i.test(lowUrl)) continue;
    const rawLang = String(s.lang || s.language || s.label || s.id || '').trim();
    if (/thumbnails?/i.test(rawLang)) continue;
    if (/^unknown$/i.test(rawLang) && (lowUrl.includes('thumb') || lowUrl.includes('sprite'))) continue;

    const proxied = `/api/anivault/proxy/subtitle?url=${encodeURIComponent(absUrl)}&ref=${encodeURIComponent(`${baseUrl}/`)}`;
    if (seen.has(absUrl.toLowerCase())) continue;
    seen.add(absUrl.toLowerCase());
    const displayLang = rawLang && !/^unknown$/i.test(rawLang) ? rawLang : 'English';
    out.push({
      url: proxied,
      rawUrl: absUrl,
      lang: displayLang,
      label: String(s.label || displayLang),
      default: Boolean(s.default || /eng/i.test(displayLang)),
    });
  }
  return out;
}

export async function probeAniFlowM3u8Manifest(
  rawUrl: string,
  referer?: string | null,
  opts: {
    timeoutMs?: number;
    fetchTextFn?: (url: string) => Promise<{ ok: boolean; status: number; text: string }>;
  } = {}
): Promise<{
  ok: boolean;
  playable: boolean;
  status?: number;
  tracks: ParsedHlsAudioTrack[];
  error?: string;
}> {
  const cacheKey = `aniflow_m3u8_probe_v2:${rawUrl}`;
  if (!opts.fetchTextFn) {
    const cached = getCache<{ ok: boolean; playable: boolean; status?: number; tracks: ParsedHlsAudioTrack[] }>(cacheKey);
    if (cached) return cached;
  }

  const ssrfCheck = await validateExternalHttpUrl(rawUrl);
  if (!ssrfCheck.ok) {
    return { ok: false, playable: false, tracks: [], error: ssrfCheck.reason };
  }

  try {
    let status = 200;
    let text = '';
    if (opts.fetchTextFn) {
      const r = await opts.fetchTextFn(rawUrl);
      status = r.status;
      text = String(r.text || '');
      if (!r.ok) return { ok: false, playable: false, status, tracks: [], error: `HTTP ${status}` };
    } else {
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegurl, text/plain, */*',
      };
      if (referer && validateExternalHttpUrlSync(referer).ok) {
        headers.Referer = referer;
      }
      const res = await fetch(ssrfCheck.url.toString(), {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(Math.max(800, opts.timeoutMs ?? 2500)),
      });
      status = res.status;
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        const failOut = { ok: false, playable: false, status, tracks: [] as ParsedHlsAudioTrack[], error: `HTTP ${status}` };
        setCache(cacheKey, failOut, 30);
        return failOut;
      }
      text = (await res.text()).slice(0, 65536);
    }

    const trimmedLow = text.trimStart().toLowerCase();
    if (trimmedLow.startsWith('<!doctype') || trimmedLow.startsWith('<html') || !trimmedLow.includes('#extm3u')) {
      const invalidOut = { ok: true, playable: false, status, tracks: [] as ParsedHlsAudioTrack[], error: 'Non-HLS body' };
      if (!opts.fetchTextFn) setCache(cacheKey, invalidOut, 45);
      return invalidOut;
    }

    const tracks = parseHlsAudioTracksFromM3u8(text);
    const out = { ok: true, playable: true, status, tracks };
    if (!opts.fetchTextFn) {
      setCache(cacheKey, out, tracks.length > 0 ? 300 : 120);
    }
    return out;
  } catch (err: any) {
    return { ok: false, playable: false, tracks: [], error: err?.message || 'M3U8 probe failed' };
  }
}

function buildEmbeddedTracksFromParsed(
  tracks: ParsedHlsAudioTrack[]
): { embeddedTracks: AniFlowEmbeddedAudioTrack[]; languages: string[] } {
  const embeddedTracks: AniFlowEmbeddedAudioTrack[] = [];
  const langs: string[] = [];
  const seenLang = new Set<string>();

  tracks.forEach((tr, idx) => {
    const det = detectLanguageFromSignals(
      { audioLang: tr.lang, audioLabel: tr.name, lang: tr.lang, name: tr.name },
      { defaultType: 'dub' }
    );
    const canonicalLang = det.lang && det.lang !== 'unknown' && det.lang !== 'multi' ? det.lang : (tr.lang || '').toLowerCase();
    if (!canonicalLang) return;
    const label = det.shortLabel && det.lang !== 'unknown' ? det.shortLabel : (tr.name || canonicalLang.toUpperCase());
    embeddedTracks.push({
      id: idx,
      providerTrackId: tr.lang || canonicalLang || String(idx),
      name: tr.name || label,
      label,
      lang: canonicalLang,
      isDefault: Boolean(tr.isDefault),
    });
    if (!seenLang.has(canonicalLang)) {
      seenLang.add(canonicalLang);
      langs.push(canonicalLang);
    }
  });

  return { embeddedTracks, languages: langs };
}

function cleanAniFlowServerDisplayName(source: any): string {
  const rawName = String(source?.serverName || source?.name || source?.server || source?.id || 'AniFlow').trim();
  const idStr = String(source?.id || '').trim().toLowerCase();
  if (rawName) return rawName;
  return idStr ? idStr.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'AniFlow';
}

export async function classifyAndNormalizeAniFlowSource(
  source: any,
  opts: {
    baseUrl: string;
    payloadIntro?: any;
    payloadOutro?: any;
    probeManifestFn?: (url: string) => Promise<{ ok: boolean; playable: boolean; status?: number; tracks: ParsedHlsAudioTrack[] }>;
  }
): Promise<AniFlowDiscoveredServer | null> {
  if (!source || typeof source !== 'object') return null;
  const sourceId = String(source.id || '').trim();
  const rawMedia = String(source.m3u8 || source.videoUrl || source.directUrl || '').trim();
  if (!sourceId || !rawMedia) return null;

  let absMediaUrl = '';
  try {
    absMediaUrl = new URL(rawMedia, opts.baseUrl).toString();
  } catch {
    return null;
  }
  const urlCheck = validateExternalHttpUrlSync(absMediaUrl);
  if (!urlCheck.ok) return null;

  const isHls = Boolean(
    source.isHls === true ||
      /\.m3u8(?:[?#]|$)/i.test(absMediaUrl) ||
      absMediaUrl.includes('/api/proxy/m3u8')
  );
  const playbackType: 'hls' | 'iframe' | 'mp4' = isHls
    ? 'hls'
    : /\.(?:mp4|mkv|webm)(?:[?#]|$)/i.test(absMediaUrl)
    ? 'mp4'
    : 'iframe';

  const explicitAudio = String(source.audio || '').trim().toLowerCase();
  const explicitType = String(source.type || '').trim().toLowerCase();
  const explicitLangText = String(source.language || '').trim();
  const displayName = cleanAniFlowServerDisplayName(source);
  const rawTracks: any[] = Array.isArray(source.audioTracks) ? source.audioTracks : [];

  const subtitles = sanitizeAniFlowSubtitles(source.subtitles, opts.baseUrl);
  const introRaw = source.intro || opts.payloadIntro || null;
  const outroRaw = source.outro || opts.payloadOutro || null;
  const intro = introRaw && typeof introRaw.start === 'number' && typeof introRaw.end === 'number' ? introRaw : null;
  const outro = outroRaw && typeof outroRaw.start === 'number' && typeof outroRaw.end === 'number' ? outroRaw : null;

  // 1. Strict RAW isolation: never mix RAW into Sub or Dub
  if (
    explicitAudio === 'raw' ||
    explicitType === 'raw' ||
    /^raw$/i.test(explicitLangText) ||
    /(?:^|[-_\s])raw(?:$|[-_\s])/i.test(sourceId)
  ) {
    return {
      id: `aniflow-${sourceId}`,
      aniflowServerId: sourceId,
      name: displayName,
      category: 'raw',
      provider: `aniflow:${sourceId}`,
      railwaySource: 'aniflow',
      railwayServerName: sourceId,
      type: 'raw',
      lang: 'unknown',
      detectedLanguage: 'unknown',
      playbackType,
      isAv: playbackType === 'hls',
      status: 'ready',
      tag: 'AniFlow RAW',
      streamUrl: playbackType === 'hls' ? buildLocalHlsProxyUrl(absMediaUrl, `${opts.baseUrl}/`) : absMediaUrl,
      rawHlsUrl: playbackType === 'hls' ? absMediaUrl : null,
      embedUrl: playbackType === 'iframe' ? absMediaUrl : null,
      audioLanguages: [],
      audioLanguagesVerified: false,
      isMultiAudio: false,
      multilingual: false,
      embeddedAudioTracks: [],
      subtitles,
      quality: source.quality ? String(source.quality) : 'Auto',
      intro,
      outro,
    };
  }

  // 2. Real Multi-Audio / Unknown / Lazy Wrapper M3U8 Manifest Verification (never trust "Multi" name or lazy stubs!)
  const claimsMulti =
    rawTracks.length > 1 ||
    /\b(?:multi|dual)[-\s]?(?:audio|dub)?\b/i.test(`${sourceId} ${displayName} ${explicitLangText}`);
  const isLazyPlayWrapper = playbackType === 'hls' && absMediaUrl.includes('/api/play?');
  const needsM3u8Probe =
    playbackType === 'hls' &&
    (claimsMulti || isLazyPlayWrapper || (!explicitLangText && rawTracks.length === 0));

  let manifestTracks: ParsedHlsAudioTrack[] = [];
  let manifestVerifiedPlayable = true;
  if (needsM3u8Probe) {
    const probe = opts.probeManifestFn
      ? await opts.probeManifestFn(absMediaUrl)
      : await probeAniFlowM3u8Manifest(absMediaUrl, `${opts.baseUrl}/`, { timeoutMs: 2500 });
    if (probe.ok) {
      manifestVerifiedPlayable = probe.playable;
      manifestTracks = probe.tracks || [];
    } else if (probe.status === 400 || probe.status === 404 || probe.status === 410) {
      manifestVerifiedPlayable = false;
    }
  }

  if (needsM3u8Probe && !manifestVerifiedPlayable) {
    // Upstream M3U8 returned 404/410/HTML or non-playlist error page — never present dead/broken stream as playable
    return null;
  }

  // Multi Server classification ONLY when >= 2 verified distinct audio languages exist in M3U8
  if (playbackType === 'hls' && manifestTracks.length >= 2) {
    const { embeddedTracks, languages } = buildEmbeddedTracksFromParsed(manifestTracks);
    if (languages.length >= 2) {
      const defaultTrack = embeddedTracks.find((t) => t.isDefault) || embeddedTracks[0];
      return {
        id: `aniflow-${sourceId}`,
        aniflowServerId: sourceId,
        name: displayName,
        category: 'multiAudio',
        provider: `aniflow:${sourceId}`,
        railwaySource: 'aniflow',
        railwayServerName: sourceId,
        type: 'dub',
        lang: 'multi',
        detectedLanguage: 'multi',
        audioLang: defaultTrack?.lang || languages[0],
        audioLanguage: 'multi',
        audioLabel: `Multi-Audio (${languages.length})`,
        playbackType: 'hls',
        isAv: true,
        status: 'ready',
        tag: `Multi-Audio (${languages.length})`,
        streamUrl: buildLocalHlsProxyUrl(absMediaUrl, `${opts.baseUrl}/`, defaultTrack?.lang || languages[0]),
        rawHlsUrl: absMediaUrl,
        embedUrl: null,
        audioLanguages: languages,
        audioLanguagesVerified: true,
        isMultiAudio: true,
        multilingual: true,
        embeddedAudioTracks: embeddedTracks,
        subtitles,
        quality: source.quality ? String(source.quality) : 'Auto',
        intro,
        outro,
      };
    }
  }

  // 3. Single-Track / Non-Multi Classification
  let resolvedSingleLangSignals: Record<string, any> = {
    name: displayName,
    lang: undefined as string | undefined,
    language: explicitLangText || undefined,
    audio: explicitAudio || undefined,
    type: explicitType || undefined,
    playbackType,
  };

  if (manifestTracks.length === 1) {
    resolvedSingleLangSignals.audioLang = manifestTracks[0].lang;
    resolvedSingleLangSignals.audioLabel = manifestTracks[0].name;
  } else if (rawTracks.length === 1) {
    const rt = rawTracks[0];
    resolvedSingleLangSignals.audioLang = rt?.lang || rt?.language || rt?.id;
    resolvedSingleLangSignals.audioLabel = rt?.label || rt?.name;
  }

  // Determine strict Sub vs Dub intent from per-source fields (NOT root payload.audio!)
  const isExplicitSourceSub = explicitAudio === 'sub' || explicitType === 'sub';
  const isExplicitSourceDub = explicitAudio === 'dub' || explicitType === 'dub';
  const defaultMode: 'sub' | 'dub' = isExplicitSourceDub ? 'dub' : isExplicitSourceSub ? 'sub' : 'dub';

  const detected = detectLanguageFromSignals(resolvedSingleLangSignals, {
    defaultType: defaultMode,
  });

  // Never allow a verified SUB source into DUB unless it genuinely carries a concrete non-Japanese Dub language
  // Never allow a generic DUB source without concrete non-Japanese language into SUB
  let finalCategory = detected.category;
  let finalLang = detected.lang;
  let finalType: 'sub' | 'dub' = detected.type;

  // Never classify an unverified "Multi" server name into multiAudio when M3U8 had < 2 tracks
  if (finalCategory === 'multiAudio' || finalLang === 'multi') {
    if (isExplicitSourceSub) {
      finalCategory = 'sub';
      finalLang = 'japanese';
      finalType = 'sub';
    } else if (manifestTracks.length === 1) {
      const oneDet = detectLanguageFromSignals(
        { audioLang: manifestTracks[0].lang, audioLabel: manifestTracks[0].name },
        { defaultType: 'dub' }
      );
      finalCategory = oneDet.category === 'multiAudio' ? 'unknownAudio' : oneDet.category;
      finalLang = oneDet.lang === 'multi' ? 'unknown' : oneDet.lang;
      finalType = oneDet.type;
    } else {
      finalCategory = playbackType === 'iframe' ? 'embed' : 'unknownAudio';
      finalLang = 'unknown';
      finalType = isExplicitSourceSub ? 'sub' : 'dub';
    }
  }

  if (isExplicitSourceSub && finalCategory !== 'sub' && finalLang === 'japanese') {
    finalCategory = 'sub';
    finalType = 'sub';
  } else if (isExplicitSourceDub && finalCategory === 'sub') {
    // Explicit DUB source without a valid Dub language detected must not sneak into Sub
    finalCategory = playbackType === 'iframe' ? 'embed' : 'unknownAudio';
    finalLang = 'unknown';
    finalType = 'dub';
  }

  if (playbackType === 'iframe' && finalCategory === 'unknownAudio') {
    finalCategory = 'embed';
  }

  const singleSpec = getSpecForLangOrCategory(finalCategory === 'embed' ? finalLang : finalCategory);
  const proxyStreamUrl =
    playbackType === 'hls'
      ? buildLocalHlsProxyUrl(
          absMediaUrl,
          `${opts.baseUrl}/`,
          finalLang !== 'unknown' ? finalLang : undefined
        )
      : absMediaUrl;

  const embeddedAudioTracks: AniFlowEmbeddedAudioTrack[] =
    manifestTracks.length === 1
      ? buildEmbeddedTracksFromParsed(manifestTracks).embeddedTracks
      : finalLang !== 'unknown'
      ? [{
          id: 0,
          providerTrackId: finalLang,
          name: singleSpec.shortLabel,
          label: singleSpec.shortLabel,
          lang: finalLang,
          isDefault: true,
        }]
      : [];

  return {
    id: `aniflow-${sourceId}`,
    aniflowServerId: sourceId,
    name: displayName,
    category: finalCategory,
    provider: `aniflow:${sourceId}`,
    railwaySource: 'aniflow',
    railwayServerName: sourceId,
    type: finalType,
    lang: finalLang,
    detectedLanguage: finalLang,
    audioLang: finalLang !== 'unknown' ? finalLang : undefined,
    audioLanguage: finalLang !== 'unknown' ? finalLang : undefined,
    audioLabel: explicitLangText || singleSpec.label,
    playbackType,
    isAv: playbackType === 'hls',
    status: 'ready',
    tag:
      finalCategory === 'sub'
        ? 'AniFlow HLS'
        : finalCategory === 'embed'
        ? 'AniFlow Embed'
        : `AniFlow ${singleSpec.shortLabel}`,
    streamUrl: proxyStreamUrl,
    rawHlsUrl: playbackType === 'hls' ? absMediaUrl : null,
    embedUrl: playbackType === 'iframe' ? absMediaUrl : null,
    audioLanguages: finalLang !== 'unknown' ? [finalLang] : [],
    audioLanguagesVerified: manifestTracks.length === 1,
    isMultiAudio: false,
    multilingual: false,
    embeddedAudioTracks,
    subtitles,
    quality: source.quality ? String(source.quality) : 'Auto',
    intro,
    outro,
  };
}

export async function fetchAniFlowPlayPayload(
  anilistId: number,
  episode: number,
  opts: { timeoutMs?: number; ttlSec?: number; signal?: AbortSignal } = {}
): Promise<{ ok: boolean; status: number; data: any | null; latencyMs: number; error?: string }> {
  const { url: baseUrl } = resolveAniFlowUrl();
  if (!isAdapterEnabled('aniflow')) {
    return { ok: false, status: 503, data: null, latencyMs: 0, error: 'AniFlow adapter disabled' };
  }
  if (!Number.isSafeInteger(anilistId) || anilistId <= 0) {
    return { ok: false, status: 400, data: null, latencyMs: 0, error: 'Valid AniList ID required' };
  }
  const epNum = Math.max(1, Math.trunc(episode));
  const cacheKey = `aniflow_play_v2:${baseUrl}:${anilistId}:${epNum}`;
  const cached = getCache<{ ok: boolean; status: number; data: any | null }>(cacheKey);
  if (cached) {
    return { ...cached, latencyMs: 0 };
  }

  const existingInFlight = aniFlowInFlightPlays.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const runner = (async () => {
    const start = performance.now();
    try {
      const target = new URL('/api/play', baseUrl);
      target.searchParams.set('anilistId', String(anilistId));
      target.searchParams.set('episode', String(epNum));
      target.searchParams.set('sources', 'true');

      const timeoutSig = AbortSignal.timeout(opts.timeoutMs ?? 4500);
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSig]) : timeoutSig;

      const res = await fetch(target.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'AnOvA-Web/2.0',
        },
        signal,
      });
      const latencyMs = Math.round(performance.now() - start);
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        const msg = `AniFlow HTTP ${res.status}`;
        if (res.status >= 500 || res.status === 429) {
          recordAdapterFailure('aniflow', {
            latencyMs,
            status: res.status,
            endpoint: target.pathname,
            message: msg,
            markUnhealthy: false,
            degraded: true,
          });
        }
        const negTtl = res.status === 404 ? 60 : 10;
        const failRes = { ok: false, status: res.status, data: null, latencyMs, error: msg };
        setCache(cacheKey, { ok: false, status: res.status, data: null }, negTtl);
        return failRes;
      }

      const data = await res.json().catch(() => null);
      if (!data || typeof data !== 'object') {
        const failRes = { ok: false, status: 502, data: null, latencyMs, error: 'Invalid JSON from AniFlow' };
        return failRes;
      }

      recordAdapterSuccess('aniflow', {
        latencyMs,
        status: res.status,
      });
      const ttl = Array.isArray(data.sources) && data.sources.length > 0 ? (opts.ttlSec ?? 180) : 30;
      setCache(cacheKey, { ok: true, status: res.status, data }, ttl);
      return { ok: true, status: res.status, data, latencyMs };
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - start);
      const isTimeout = err?.name === 'TimeoutError' || /timeout|abort/i.test(String(err?.message || ''));
      recordAdapterFailure('aniflow', {
        latencyMs,
        status: isTimeout ? 408 : 0,
        endpoint: '/api/play',
        message: err?.message || 'Network error',
        markUnhealthy: false,
        degraded: true,
      });
      return {
        ok: false,
        status: isTimeout ? 408 : 0,
        data: null,
        latencyMs,
        error: err?.message || 'AniFlow request failed',
      };
    }
  })().finally(() => {
    aniFlowInFlightPlays.delete(cacheKey);
  });

  aniFlowInFlightPlays.set(cacheKey, runner);
  return runner;
}

export async function discoverAniFlowSourcesForEpisode(params: {
  anilistId?: number | null;
  malId?: number | null;
  title?: string;
  titles?: string[];
  format?: string;
  season?: number | null;
  ep: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  playFetcher?: (alId: number, ep: number) => Promise<{ ok: boolean; status: number; data: any | null; error?: string }>;
  manifestProbeFn?: (url: string) => Promise<{ ok: boolean; playable: boolean; status?: number; tracks: ParsedHlsAudioTrack[] }>;
}): Promise<AniFlowDiscoveryResult> {
  const { url: baseUrl } = resolveAniFlowUrl();
  const alId = Number(params.anilistId);
  const ep = Math.max(1, Math.trunc(Number(params.ep) || 1));

  if (!Number.isSafeInteger(alId) || alId <= 0) {
    return {
      connected: false,
      ok: false,
      anilistId: null,
      malId: null,
      animeTitle: '',
      episode: ep,
      season: null,
      items: [],
      hasSub: false,
      hasDub: false,
      hasRaw: false,
      hasMultiAudio: false,
      verifiedAudioLanguages: [],
      error: 'AniFlow requires an AniList ID',
    };
  }

  const upstream = params.playFetcher
    ? await params.playFetcher(alId, ep)
    : await fetchAniFlowPlayPayload(alId, ep, { timeoutMs: params.timeoutMs, signal: params.signal });

  if (!upstream.ok || !upstream.data) {
    return {
      connected: false,
      ok: false,
      partial: upstream.status !== 404,
      anilistId: alId,
      malId: params.malId || null,
      animeTitle: params.title || '',
      episode: ep,
      season: params.season ?? null,
      items: [],
      hasSub: false,
      hasDub: false,
      hasRaw: false,
      hasMultiAudio: false,
      verifiedAudioLanguages: [],
      status: upstream.status,
      error: upstream.error || 'AniFlow unavailable',
    };
  }

  const payload = upstream.data;
  const gotAlId = Number(payload.anilistId);
  const gotMalId = Number(payload.malId) || null;
  const gotEpisode = Number(payload.episode);
  const gotTitle = String(payload.title || '').trim();
  const gotFormat = String(payload.format || payload.type || '').trim();
  const gotSeason =
    payload.season !== undefined && payload.season !== null && String(payload.season).trim() !== ''
      ? Number(payload.season)
      : null;

  const expectedTitles = Array.from(
    new Set([params.title, ...(Array.isArray(params.titles) ? params.titles : [])].filter((t): t is string => Boolean(t && t.trim())))
  );

  const canonicalIdMatched = Number.isFinite(gotAlId) && gotAlId === alId;
  const episodeMatched = Number.isFinite(gotEpisode) && gotEpisode === ep;
  const malMatched = !params.malId || !gotMalId || Number(params.malId) === gotMalId;
  const titleMatched =
    expectedTitles.length === 0 ||
    !gotTitle ||
    titlesMatchAny(gotTitle, expectedTitles, { formatA: gotFormat || undefined, formatB: params.format || undefined });
  const formatMatched = aniFlowFormatMatches(params.format, gotFormat);
  const seasonMatched = aniFlowSeasonMatches(params.season, payload.season, { canonicalIdMatched });

  if (!canonicalIdMatched || !episodeMatched || !malMatched || !titleMatched || !formatMatched || !seasonMatched) {
    return {
      connected: true,
      ok: false,
      anilistId: gotAlId || alId,
      malId: gotMalId,
      animeTitle: gotTitle,
      format: gotFormat || undefined,
      episode: ep,
      season: gotSeason,
      items: [],
      hasSub: false,
      hasDub: false,
      hasRaw: false,
      hasMultiAudio: false,
      verifiedAudioLanguages: [],
      status: 409,
      error: 'AniFlow identity, format, episode, or season did not match the request.',
    };
  }

  const rawSources: any[] = Array.isArray(payload.sources) ? payload.sources : [];
  const normalizedItems = (
    await Promise.all(
      rawSources.map((src) =>
        classifyAndNormalizeAniFlowSource(src, {
          baseUrl,
          payloadIntro: payload.intro,
          payloadOutro: payload.outro,
          probeManifestFn: params.manifestProbeFn,
        })
      )
    )
  ).filter((x): x is AniFlowDiscoveredServer => Boolean(x));

  const verifiedAudioSet = new Set<string>();
  for (const item of normalizedItems) {
    for (const l of item.audioLanguages) {
      if (l && l !== 'unknown' && l !== 'multi') verifiedAudioSet.add(l);
    }
  }

  recordAniFlowAvailability(alId, ep, normalizedItems);

  return {
    connected: true,
    ok: true,
    anilistId: gotAlId,
    malId: gotMalId,
    animeTitle: gotTitle,
    format: gotFormat || undefined,
    episode: ep,
    season: gotSeason,
    items: normalizedItems,
    hasSub: normalizedItems.some((i) => i.category === 'sub'),
    hasDub: normalizedItems.some((i) => i.category !== 'sub' && i.category !== 'raw' && i.category !== 'embed' && i.category !== 'unknownAudio'),
    hasRaw: normalizedItems.some((i) => i.category === 'raw'),
    hasMultiAudio: normalizedItems.some((i) => i.category === 'multiAudio' && i.audioLanguagesVerified),
    verifiedAudioLanguages: Array.from(verifiedAudioSet),
    status: 200,
  };
}

export async function resolveAniFlowStream(params: {
  serverId?: string;
  provider?: string;
  anilistId?: number | null;
  malId?: number | null;
  title?: string;
  titles?: string[];
  format?: string;
  season?: number | null;
  ep: number;
  type?: 'sub' | 'dub' | 'raw';
  lang?: string;
  discoveryFn?: typeof discoverAniFlowSourcesForEpisode;
  probeManifestFn?: (url: string) => Promise<{ ok: boolean; playable: boolean; status?: number; tracks: ParsedHlsAudioTrack[]; error?: string }>;
}): Promise<AniFlowResolvedStream> {
  const { url: baseUrl } = resolveAniFlowUrl();
  const discovery = await (params.discoveryFn || discoverAniFlowSourcesForEpisode)({
    anilistId: params.anilistId,
    malId: params.malId,
    title: params.title,
    titles: params.titles,
    format: params.format,
    season: params.season,
    ep: params.ep,
  });

  if (!discovery.ok) {
    return {
      ok: false,
      unavailable: true,
      error: discovery.error || `AniFlow stream unavailable for Episode ${params.ep}.`,
    };
  }

  const rawProv = String(params.provider || '').trim();
  const requestedServerId = String(
    rawProv.startsWith('aniflow:')
      ? rawProv.slice('aniflow:'.length)
      : (params.serverId || '').replace(/^aniflow-/i, '')
  ).trim();

  const reqLangNorm = String(params.lang || '').trim().toLowerCase();
  const reqType = params.type;

  let chosen: AniFlowDiscoveredServer | undefined;
  if (requestedServerId) {
    chosen = discovery.items.find(
      (item) =>
        item.aniflowServerId.toLowerCase() === requestedServerId.toLowerCase() ||
        item.id.toLowerCase() === requestedServerId.toLowerCase() ||
        item.id.toLowerCase() === `aniflow-${requestedServerId.toLowerCase()}`
    );
  }

  // Fallback pick ONLY within matching requested audio mode/language (never swap Sub <-> Dub silently)
  if (!chosen && !requestedServerId) {
    if (reqType === 'raw') {
      chosen = discovery.items.find((i) => i.category === 'raw');
    } else if (reqType === 'sub') {
      chosen =
        discovery.items.find((i) => i.category === 'sub') ||
        discovery.items.find((i) => i.category === 'multiAudio' && i.audioLanguagesVerified && i.audioLanguages.includes('japanese'));
    } else if (reqType === 'dub') {
      if (reqLangNorm && reqLangNorm !== 'dub' && reqLangNorm !== 'multi') {
        const spec = getSpecForLangOrCategory(reqLangNorm);
        chosen =
          discovery.items.find((i) => i.category === spec.category || i.lang === spec.lang) ||
          discovery.items.find((i) => i.category === 'multiAudio' && i.audioLanguagesVerified && i.audioLanguages.includes(spec.lang));
      } else {
        chosen =
          discovery.items.find((i) => i.category === 'englishDub') ||
          discovery.items.find((i) => i.category === 'multiAudio' && i.audioLanguagesVerified) ||
          discovery.items.find((i) => i.type === 'dub' && i.category !== 'raw');
      }
    }
  }

  if (!chosen) {
    return {
      ok: false,
      unavailable: true,
      error: `AniFlow ${requestedServerId || reqType || 'stream'} is unavailable for Episode ${params.ep}.`,
    };
  }

  // Strict Sub vs Dub vs Raw boundary guard even when explicit serverId was passed
  if (reqType === 'raw' && chosen.category !== 'raw') {
    return {
      ok: false,
      unavailable: true,
      error: `Selected AniFlow server ${chosen.name} is not a RAW source.`,
    };
  }
  if (reqType === 'sub' && chosen.category !== 'sub' && !(chosen.category === 'multiAudio' && chosen.audioLanguages.includes('japanese'))) {
    return {
      ok: false,
      unavailable: true,
      error: `Selected AniFlow server ${chosen.name} does not contain Japanese Sub audio.`,
    };
  }
  if (reqType === 'dub') {
    const verifiedMulti = chosen.category === 'multiAudio'
      && chosen.audioLanguagesVerified
      && chosen.audioLanguages.length >= 2;

    const concreteDub = chosen.category.endsWith('Dub');

    if (!concreteDub && !verifiedMulti) {
      return {
        ok: false,
        unavailable: true,
        error: `Selected AniFlow server ${chosen.name} is not a verified Dub source.`,
      };
    }

    if (reqLangNorm && !['dub', 'multi', 'unknown'].includes(reqLangNorm)) {
      const requestedSpec = getSpecForLangOrCategory(reqLangNorm);
      const languageAvailable = verifiedMulti
        ? chosen.audioLanguages.includes(requestedSpec.lang)
        : chosen.category === requestedSpec.category || chosen.lang === requestedSpec.lang;

      if (!languageAvailable) {
        return {
          ok: false,
          unavailable: true,
          error: `Selected AniFlow server ${chosen.name} does not provide ${requestedSpec.lang} audio.`,
        };
      }
    }
  }

  // Verify chosen HLS manifest actually serves valid #EXTM3U (reject Cloudflare 502/404 HTML error bodies cleanly)
  if (chosen.playbackType === 'hls' && chosen.rawHlsUrl && (!params.discoveryFn || params.probeManifestFn)) {
    const manifestProbe = params.probeManifestFn
      ? await params.probeManifestFn(chosen.rawHlsUrl)
      : await probeAniFlowM3u8Manifest(chosen.rawHlsUrl, `${baseUrl}/`, { timeoutMs: 3200 });
    if (
      (manifestProbe.ok && !manifestProbe.playable) ||
      (manifestProbe.status !== undefined && manifestProbe.status >= 400)
    ) {
      return {
        ok: false,
        unavailable: true,
        error: `${chosen.name} returned an unplayable upstream stream (${manifestProbe.error || `HTTP ${manifestProbe.status}`}).`,
      };
    }
  }

  // If targeting a specific language within a Multi-Audio HLS stream, ensure preferLang reflects it cleanly
  let finalStreamUrl = chosen.streamUrl;
  let finalDetectedLang = chosen.detectedLanguage;
  if (
    chosen.playbackType === 'hls' &&
    chosen.rawHlsUrl &&
    chosen.category === 'multiAudio' &&
    reqLangNorm &&
    reqLangNorm !== 'multi' &&
    reqLangNorm !== 'unknown'
  ) {
    const reqSpec = getSpecForLangOrCategory(reqLangNorm);
    if (chosen.audioLanguages.includes(reqSpec.lang)) {
      finalStreamUrl = buildLocalHlsProxyUrl(chosen.rawHlsUrl, `${baseUrl}/`, reqSpec.lang);
      finalDetectedLang = reqSpec.lang;
    }
  }

  return {
    ok: true,
    serverId: chosen.id,
    streamUrl: finalStreamUrl,
    m3u8: chosen.rawHlsUrl || null,
    embedUrl: chosen.embedUrl || null,
    playbackMode: chosen.playbackType,
    serverName: chosen.name,
    provider: chosen.provider,
    detectedLanguage: finalDetectedLang,
    audioMode: chosen.type,
    audioLanguages: chosen.audioLanguages,
    audioLanguagesVerified: chosen.audioLanguagesVerified,
    multilingual: chosen.multilingual,
    embeddedAudioTracks: chosen.embeddedAudioTracks,
    audioTracks: chosen.embeddedAudioTracks,
    subtitles: chosen.subtitles,
    intro: chosen.intro || null,
    outro: chosen.outro || null,
    quality: chosen.quality || 'Auto',
  };
}

export async function warmAniFlowAvailabilityForAniList(
  anilistId?: number | null,
  hints: { malId?: number | null; title?: string; format?: string; timeoutMs?: number } = {}
): Promise<AniFlowCachedAvailability | null> {
  const idNum = Number(anilistId);
  if (!Number.isSafeInteger(idNum) || idNum <= 0) return null;
  const cached = getCachedAniFlowAvailabilityForAniList(idNum);
  if (cached) return cached;
  await discoverAniFlowSourcesForEpisode({
    anilistId: idNum,
    malId: hints.malId || undefined,
    title: hints.title,
    format: hints.format,
    ep: 1,
    timeoutMs: hints.timeoutMs ?? 1500,
  }).catch(() => null);
  return getCachedAniFlowAvailabilityForAniList(idNum);
}

export async function checkAniFlowAdapterHealth(): Promise<AdapterHealthCheckResult> {
  const { url } = resolveAniFlowUrl();
  const start = performance.now();
  try {
    const res = await fetch(`${url}/api/play?anilistId=21&episode=1&sources=true`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'AnOvA-Web/2.0' },
      signal: AbortSignal.timeout(3500),
    });
    const latencyMs = Math.round(performance.now() - start);
    const data = res.ok ? await res.json().catch(() => null) : null;
    await res.body?.cancel().catch(() => {});
    const ok = Boolean(res.ok && data && Array.isArray(data.sources) && data.sources.length > 0);
    if (ok) {
      recordAdapterSuccess('aniflow', { latencyMs, status: res.status });
    } else {
      recordAdapterFailure('aniflow', {
        latencyMs,
        status: res.status,
        endpoint: '/api/play',
        message: `HTTP ${res.status}`,
        markUnhealthy: false,
        degraded: true,
      });
    }
    return {
      id: 'aniflow',
      ok,
      configured: true,
      healthState: ok ? (latencyMs > 4000 ? 'degraded' : 'online') : 'degraded',
      status: res.status,
      latencyMs,
      baseUrl: url,
      providers: ['katana', 'flow', 'animex', 'buzz'],
    };
  } catch (err: any) {
    const latencyMs = Math.round(performance.now() - start);
    recordAdapterFailure('aniflow', {
      latencyMs,
      status: 0,
      endpoint: '/api/play',
      message: err?.message || 'Health probe failed',
      markUnhealthy: false,
      degraded: true,
    });
    return {
      id: 'aniflow',
      ok: false,
      configured: true,
      healthState: 'offline',
      status: 0,
      latencyMs,
      baseUrl: url,
      providers: ['katana', 'flow', 'animex', 'buzz'],
      error: err?.message || 'Health check failed',
    };
  }
}
