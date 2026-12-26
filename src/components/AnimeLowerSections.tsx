// @ts-nocheck
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  Film,
  Info,
  Layers,
  Sparkles,
  Star,
  Tv,
  UserCheck,
  Calendar,
  BookOpen,
} from 'lucide-react';
import { AnimeCard } from './AnimeCard';
import { sanitizePosterUrl } from '../lib/api';
import { buildAnimeDetailRoute, buildAnimeWatchRoute } from '../lib/animeNavigation';
import { isClientCrossoverOrSpinoffNoiseTitle, ValidSeasonOption } from '../lib/seasonDubHelper';
import { fetchAnimeMetadata, isInvalidImage, markImageUrlFailed } from '../services/animeMetadataService';

interface AnimeLowerSectionsProps {
  anime: any;
  seasons?: any[];
  seasonOptions?: ValidSeasonOption[];
  activeSeasonNumber?: number;
  onSelectSeason?: (seasonOpt: ValidSeasonOption) => void;
  episodesCount?: number;
  mode?: 'detail' | 'watch';
}

function stripHtmlTags(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

function formatStatusLabel(status?: string): string {
  if (!status) return 'Streaming';
  const s = String(status).trim().toUpperCase();
  if (s === 'RELEASING') return 'Ongoing (Airing)';
  if (s === 'FINISHED') return 'Completed';
  if (s === 'NOT_YET_RELEASED') return 'Upcoming';
  if (s === 'CANCELLED') return 'Cancelled';
  if (s === 'HIATUS') return 'On Hiatus';
  return String(status).trim();
}

function formatRelationBadge(rel?: string, isCurrent?: boolean): string {
  if (isCurrent) return 'Viewing';
  const r = String(rel || '').trim().toUpperCase();
  if (!r) return 'Related';
  if (r === 'PREQUEL') return 'Prequel';
  if (r === 'SEQUEL') return 'Sequel';
  if (r === 'SIDE_STORY') return 'Side Story';
  if (r === 'SPIN_OFF') return 'Spin-Off';
  if (r === 'PARENT') return 'Main Story';
  if (r === 'ALTERNATIVE') return 'Alternative';
  if (r === 'SUMMARY') return 'Summary';
  return r.replace(/_/g, ' ');
}

function getCanonicalIdSet(item: any): Set<string> {
  const keys = new Set<string>();
  if (!item) return keys;
  const ids = [item.id, item.anilistId, item.al_id, item.malId, item.mal_id];
  for (const v of ids) {
    if (v !== undefined && v !== null && String(v).trim()) {
      keys.add(String(v).trim().toLowerCase());
    }
  }
  const cleanTitle = String(item.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (cleanTitle.length >= 3) {
    keys.add(`t:${cleanTitle}`);
  }
  return keys;
}

function isSameAnime(a: any, b: any): boolean {
  const keysA = getCanonicalIdSet(a);
  const keysB = getCanonicalIdSet(b);
  for (const k of keysA) {
    if (keysB.has(k)) return true;
  }
  return false;
}

function deduplicateItems(items: any[]): any[] {
  const seen = new Set<string>();
  const out: any[] = [];
  for (const item of items) {
    if (!item) continue;
    const title = String(item.englishTitle || item.titleEnglish || item.titles?.english || item.title || item.titles?.romaji || '').trim();
    const id = String(item.id || item.anilistId || item.al_id || item.malId || item.mal_id || '').trim();
    if (!id || !title || /^anime\s*#?\d+$/i.test(title)) continue;

    const keys = getCanonicalIdSet({ ...item, title, id });
    let duplicate = false;
    for (const k of keys) {
      if (seen.has(k)) {
        duplicate = true;
        break;
      }
    }
    if (duplicate) continue;
    for (const k of keys) seen.add(k);

    out.push({
      ...item,
      id,
      title,
      poster: sanitizePosterUrl(item.poster || item.images?.poster, title, id),
    });
  }
  return out;
}

function WatchOrderThumb({ item }: { item: any }) {
  const numericId = /^\d+$/.test(String(item?.anilistId || item?.al_id || item?.id || ''))
    ? String(item?.anilistId || item?.al_id || item?.id)
    : undefined;
  const initial = sanitizePosterUrl(item?.poster, item?.title, numericId || item?.id);
  const [src, setSrc] = useState(initial);
  const [exhausted, setExhausted] = useState(false);
  const retriedRef = useRef(false);

  useEffect(() => {
    const next = sanitizePosterUrl(item?.poster, item?.title, numericId || item?.id);
    setSrc(next);
    setExhausted(false);
    retriedRef.current = false;
  }, [item?.poster, item?.title, item?.id, numericId]);

  useEffect(() => {
    if (src && !isInvalidImage(src)) return;
    if (!item?.title && !numericId) {
      setExhausted(true);
      return;
    }
    let cancelled = false;
    fetchAnimeMetadata(item?.title || '', numericId)
      .then((meta) => {
        if (cancelled) return;
        if (meta?.poster && !isInvalidImage(meta.poster)) {
          setSrc(meta.poster);
        } else {
          setExhausted(true);
        }
      })
      .catch(() => {
        if (!cancelled) setExhausted(true);
      });
    return () => {
      cancelled = true;
    };
  }, [src, item?.title, numericId]);

  if (exhausted || !src) {
    return (
      <div className="w-full h-full bg-gradient-to-br from-[#0d1b38] to-[#070d1c] flex items-center justify-center">
        <Film size={18} className="text-cyan-400/70" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={item?.title}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => {
        markImageUrlFailed(src);
        if (!retriedRef.current && (item?.title || numericId)) {
          retriedRef.current = true;
          setSrc('');
        } else {
          setExhausted(true);
        }
      }}
      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
    />
  );
}

export function AnimeLowerSections({
  anime,
  seasons = [],
  seasonOptions = [],
  activeSeasonNumber,
  onSelectSeason,
  episodesCount,
  mode = 'detail',
}: AnimeLowerSectionsProps) {
  const seasonsScrollRef = useRef<HTMLDivElement | null>(null);
  const watchOrderScrollRef = useRef<HTMLDivElement | null>(null);
  const recScrollRef = useRef<HTMLDivElement | null>(null);
  const [genreFallbackRecs, setGenreFallbackRecs] = useState<any[]>([]);
  const [searchParams] = useSearchParams();
  const preservedAudio = mode === 'watch' ? (searchParams.get('audio') || searchParams.get('type') || undefined) : undefined;
  const preservedLang = mode === 'watch' ? (searchParams.get('lang') || undefined) : undefined;

  const genreList = useMemo(() => {
    if (Array.isArray(anime?.genres)) {
      return anime.genres.map((g: any) => String(g || '').trim()).filter(Boolean);
    }
    if (typeof anime?.genres === 'string' && anime.genres.trim()) {
      return anime.genres
        .split(',')
        .map((g: string) => g.trim())
        .filter(Boolean);
    }
    return [];
  }, [anime?.genres]);

  // Fetch lightweight genre recommendations only when API didn't already supply enough recommendations
  useEffect(() => {
    const apiRecCount = Array.isArray(anime?.recommendations) ? anime.recommendations.length : 0;
    const primaryGenre = genreList[0];
    if (apiRecCount >= 4 || !primaryGenre) {
      setGenreFallbackRecs([]);
      return;
    }

    const controller = new AbortController();
    fetch(`/api/emnex/genre/${encodeURIComponent(primaryGenre)}?page=1`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (controller.signal.aborted) return;
        const items = Array.isArray(json?.data) ? json.data : [];
        if (items.length > 0) {
          setGenreFallbackRecs(items.slice(0, 14));
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [anime?.id, anime?.recommendations, genreList]);

  // Build deduplicated Watch Order / Related Franchise list (ordered Prequels -> Current -> Sequels/Others)
  const watchOrderItems = useMemo(() => {
    const rawCombined = [
      ...(Array.isArray(seasons) ? seasons : []).filter((s: any) => !s?.isInternalSeasonHub),
      ...(Array.isArray(anime?.watchOrder) ? anime.watchOrder : []),
      ...(Array.isArray(anime?.relations) ? anime.relations : []),
      ...(Array.isArray(anime?.related) ? anime.related : []),
    ].filter((item: any) => {
      if (!item || typeof item !== 'object') return false;
      const rel = String(item.relationType || item.relation || '').trim().toUpperCase();
      if (rel === 'CHARACTER' || rel === 'ALTERNATIVE' || rel === 'SUMMARY' || rel === 'COMPILATION' || rel === 'ADAPTATION' || rel === 'OTHER' || rel === 'SOURCE') {
        return false;
      }
      if (isClientCrossoverOrSpinoffNoiseTitle(item.title || item.englishTitle || item.romajiTitle)) {
        return false;
      }
      return true;
    });
    const relatedOnly = deduplicateItems(rawCombined).filter((item) => !isSameAnime(item, anime));
    if (relatedOnly.length === 0) return [];

    const prequels = relatedOnly.filter((x) =>
      String(x.relationType || x.relation || '').toUpperCase() === 'PREQUEL'
    );
    const sequels = relatedOnly.filter((x) =>
      String(x.relationType || x.relation || '').toUpperCase() === 'SEQUEL'
    );
    const others = relatedOnly.filter((x) => {
      const r = String(x.relationType || x.relation || '').toUpperCase();
      return r !== 'PREQUEL' && r !== 'SEQUEL';
    });

    const currentEntry = {
      ...anime,
      id: String(anime?.id || ''),
      poster: sanitizePosterUrl(anime?.poster, anime?.title, anime?.id),
      isCurrentViewing: true,
      relationType: 'Viewing',
    };

    return [...prequels, currentEntry, ...sequels, ...others];
  }, [seasons, anime]);

  // Build strictly serial-ordered TV Seasons list (Season 1, Season 2, Season 3...) separate from Watch Order
  const sortedSeasonCards = useMemo(() => {
    if (!Array.isArray(seasonOptions) || seasonOptions.length === 0) return [];
    const excludedFormats = new Set(['MOVIE', 'SPECIAL', 'OVA', 'MUSIC', 'MANGA', 'NOVEL', 'ONE_SHOT']);
    return [...seasonOptions]
      .filter((s) => s && Number(s.seasonNumber) >= 1 && !excludedFormats.has(String(s.format || s.type || '').toUpperCase()))
      .sort((a, b) => Number(a.seasonNumber) - Number(b.seasonNumber));
  }, [seasonOptions]);

  // Build deduplicated Recommended / More Like This list (live API only)
  const recommendedItems = useMemo(() => {
    const apiRecs = Array.isArray(anime?.recommendations) ? anime.recommendations : [];
    const merged = deduplicateItems([
      ...apiRecs,
      ...genreFallbackRecs,
    ]).filter((item) => !isSameAnime(item, anime));

    return merged.slice(0, 14);
  }, [anime, genreFallbackRecs]);

  if (!anime) return null;

  const isMovie =
    String(anime?.type || anime?.format || '').toUpperCase() === 'MOVIE' ||
    Boolean(anime?.categories?.movies || anime?.categories?.movie);
  const resolvedEpisodes =
    typeof episodesCount === 'number' && episodesCount > 0
      ? episodesCount
      : typeof anime?.episodes === 'number' && anime.episodes > 0
        ? anime.episodes
        : undefined;

  const studiosDisplay =
    Array.isArray(anime?.studios) && anime.studios.length > 0
      ? anime.studios.join(', ')
      : anime?.studio || 'N/A';
  const directorDisplay = anime?.director ? String(anime.director) : 'N/A';
  const formatDisplay = String(anime?.type || anime?.format || 'TV').toUpperCase();
  const statusDisplay = formatStatusLabel(anime?.status);
  const seasonYearDisplay =
    anime?.season ||
    anime?.released ||
    (anime?.season_year || anime?.year ? String(anime.season_year || anime.year) : 'N/A');
  const durationDisplay = anime?.duration || (isMovie ? 'Feature Film' : '24 min');
  const ratingDisplay = anime?.rating ? `★ ${anime.rating}` : 'N/A';
  const synopsisText = stripHtmlTags(anime?.description || anime?.synopsis) || 'No detailed synopsis available.';

  const scrollRow = (ref: React.RefObject<HTMLDivElement | null>, dir: 'left' | 'right') => {
    if (!ref.current) return;
    const offset = ref.current.clientWidth * 0.75;
    ref.current.scrollBy({ left: dir === 'left' ? -offset : offset, behavior: 'smooth' });
  };

  return (
    <div className="space-y-8 mt-10">
      {/* 0. VERIFIED SEASONS (Strictly Serial Order, Separate from Watch Order) */}
      {sortedSeasonCards.length > 0 && (
        <section aria-label="Seasons" className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] sm:text-base font-semibold text-white tracking-tight flex items-center gap-2">
              <Layers size={17} className="text-[#00e5ff]" />
              <span>Seasons ({sortedSeasonCards.length})</span>
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollRow(seasonsScrollRef, 'left')}
                aria-label="Scroll seasons left"
                className="min-w-[34px] min-h-[32px] px-2.5 py-1.5 rounded-lg bg-[#0c0e13] border border-white/[0.13] text-zinc-300 hover:text-white hover:border-white/30 transition-colors cursor-pointer flex items-center justify-center"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                onClick={() => scrollRow(seasonsScrollRef, 'right')}
                aria-label="Scroll seasons right"
                className="min-w-[34px] min-h-[32px] px-2.5 py-1.5 rounded-lg bg-[#0c0e13] border border-white/[0.13] text-zinc-300 hover:text-white hover:border-white/30 transition-colors cursor-pointer flex items-center justify-center"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div
            ref={seasonsScrollRef}
            className="flex gap-3 overflow-x-auto scrollbar-none scroll-smooth pb-1.5 touch-pan-x"
          >
            {sortedSeasonCards.map((sOpt) => {
              const isSelected = Number(activeSeasonNumber || 1) === Number(sOpt.seasonNumber);
              const effectiveEpCount =
                sortedSeasonCards.length === 1 && resolvedEpisodes && resolvedEpisodes > 0
                  ? resolvedEpisodes
                  : (isSelected && resolvedEpisodes && resolvedEpisodes > 0 && !sOpt.episodes ? resolvedEpisodes : sOpt.episodes);
              const metaLine = [
                sOpt.year,
                sOpt.format || 'TV',
                effectiveEpCount ? `${effectiveEpCount} EP` : null,
              ]
                .filter(Boolean)
                .join(' · ');

              const cardBody = (
                <>
                  <div className="w-16 h-22 sm:w-[68px] sm:h-24 rounded-lg overflow-hidden bg-[#060a14] shrink-0 border border-white/10 relative flex items-center justify-center">
                    <WatchOrderThumb
                      item={{
                        id: sOpt.targetId,
                        anilistId: sOpt.anilistId,
                        malId: sOpt.malId,
                        title: sOpt.title || anime?.title,
                        poster: sOpt.poster || anime?.poster,
                      }}
                    />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5 text-left">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium">
                        <span className={isSelected ? 'text-[#00e5ff] font-semibold' : 'text-zinc-300'}>
                          {sOpt.label || `Season ${sOpt.seasonNumber}`}
                        </span>
                        {isSelected && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white text-black font-semibold leading-none">
                            Active
                          </span>
                        )}
                      </div>
                      <h4 className="text-xs sm:text-sm font-semibold text-white line-clamp-2 group-hover:text-zinc-200 transition-colors leading-snug">
                        {sOpt.title || anime?.title}
                      </h4>
                    </div>
                    {metaLine && (
                      <p className="text-[11px] text-zinc-400 font-medium truncate">
                        {metaLine}
                      </p>
                    )}
                  </div>
                </>
              );

              if (onSelectSeason) {
                return (
                  <button
                    key={`season-card-${sOpt.targetId}-${sOpt.seasonNumber}`}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelectSeason(sOpt)}
                    className={`w-[240px] sm:w-[270px] shrink-0 flex gap-3 p-2.5 rounded-xl border transition-colors duration-200 group cursor-pointer ${
                      isSelected
                        ? 'bg-[#0d1422] border-white/40 ring-1 ring-white/20'
                        : 'bg-[#0a0c10] border-white/[0.12] hover:border-white/25 hover:bg-[#11141c]'
                    }`}
                  >
                    {cardBody}
                  </button>
                );
              }

              const route =
                mode === 'watch'
                  ? buildAnimeWatchRoute(
                      { ...anime, id: sOpt.targetId, title: sOpt.title || anime?.title, poster: sOpt.poster || anime?.poster },
                      { ep: 1, season: sOpt.seasonNumber, id: sOpt.targetId, audio: preservedAudio, lang: preservedLang }
                    )
                  : buildAnimeDetailRoute({ ...anime, id: sOpt.targetId, title: sOpt.title || anime?.title, poster: sOpt.poster || anime?.poster });

              return (
                <Link
                  key={`season-card-${sOpt.targetId}-${sOpt.seasonNumber}`}
                  to={route.to}
                  state={route.state}
                  className={`w-[240px] sm:w-[270px] shrink-0 flex gap-3 p-2.5 rounded-xl border transition-colors duration-200 group ${
                    isSelected
                      ? 'bg-[#0d1422] border-white/40 ring-1 ring-white/20'
                      : 'bg-[#0a0c10] border-white/[0.12] hover:border-white/25 hover:bg-[#11141c]'
                  }`}
                >
                  {cardBody}
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* 1. WATCH ORDER / RELATED ANIME */}
      {watchOrderItems.length > 0 && (
        <section aria-label="Watch Order and Related Anime" className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] sm:text-base font-semibold text-white tracking-tight flex items-center gap-2">
              {mode !== 'watch' && <Layers size={17} className="text-zinc-300" />}
              <span>{mode === 'watch' ? 'Watch Order' : 'Watch Order & Related'}</span>
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollRow(watchOrderScrollRef, 'left')}
                aria-label="Scroll watch order left"
                className="min-w-[34px] min-h-[32px] px-2.5 py-1.5 rounded-lg bg-[#0c0e13] border border-white/[0.13] text-zinc-300 hover:text-white hover:border-white/30 transition-colors cursor-pointer flex items-center justify-center"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                onClick={() => scrollRow(watchOrderScrollRef, 'right')}
                aria-label="Scroll watch order right"
                className="min-w-[34px] min-h-[32px] px-2.5 py-1.5 rounded-lg bg-[#0c0e13] border border-white/[0.13] text-zinc-300 hover:text-white hover:border-white/30 transition-colors cursor-pointer flex items-center justify-center"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div
            ref={watchOrderScrollRef}
            className="flex gap-3 overflow-x-auto scrollbar-none scroll-smooth pb-1.5 touch-pan-x"
          >
            {watchOrderItems.map((item, idx) => {
              const isCurrent = Boolean(item.isCurrentViewing);
              const route =
                mode === 'watch'
                  ? buildAnimeWatchRoute(item, { audio: preservedAudio, lang: preservedLang })
                  : buildAnimeDetailRoute(item);
              const orderIndex = String(idx + 1).padStart(2, '0');
              const relBadge = formatRelationBadge(item.relationType || item.relation, isCurrent);
              const metaLine = [
                item.season_year || item.year,
                item.type || item.format || 'TV',
                item.episodes ? `${item.episodes} EP` : null,
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <Link
                  key={`wo-${item.id || idx}-${idx}`}
                  to={route.to}
                  state={route.state}
                  className={`w-[240px] sm:w-[270px] shrink-0 flex gap-3 p-2.5 rounded-xl border transition-colors duration-200 group ${
                    isCurrent
                      ? 'bg-[#0d1016] border-white/30'
                      : 'bg-[#0a0c10] border-white/[0.12] hover:border-white/25 hover:bg-[#11141c]'
                  }`}
                >
                  <div className="w-16 h-22 sm:w-[68px] sm:h-24 rounded-lg overflow-hidden bg-[#060a14] shrink-0 border border-white/10 relative flex items-center justify-center">
                    <WatchOrderThumb item={item} />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium">
                        <span className="text-zinc-400 tabular-nums">{orderIndex}</span>
                        <span className="text-zinc-600">·</span>
                        <span className={isCurrent ? 'text-white font-semibold' : 'text-zinc-300'}>
                          {relBadge}
                        </span>
                      </div>
                      <h4 className="text-xs sm:text-sm font-semibold text-white line-clamp-2 group-hover:text-zinc-200 transition-colors leading-snug">
                        {item.title}
                      </h4>
                    </div>
                    {metaLine && (
                      <p className="text-[11px] text-zinc-400 font-medium truncate">
                        {metaLine}
                      </p>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. MORE ANIME / RECOMMENDED FOR YOU */}
      {recommendedItems.length > 0 && (
        <section aria-label="Recommended Anime" className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-base sm:text-lg font-black text-white tracking-tight flex items-center gap-2">
              <Sparkles size={18} className="text-[#00e5ff]" />
              <span>Recommended &amp; More Like This</span>
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollRow(recScrollRef, 'left')}
                aria-label="Scroll recommendations left"
                className="p-1.5 rounded-lg bg-[#0c1427] border border-white/10 text-zinc-300 hover:text-white hover:border-[#00d2ff]/50 transition-colors cursor-pointer"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                onClick={() => scrollRow(recScrollRef, 'right')}
                aria-label="Scroll recommendations right"
                className="p-1.5 rounded-lg bg-[#0c1427] border border-white/10 text-zinc-300 hover:text-white hover:border-[#00d2ff]/50 transition-colors cursor-pointer"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>

          <div
            ref={recScrollRef}
            className="flex gap-3 sm:gap-3.5 overflow-x-auto scrollbar-none scroll-smooth pb-2 touch-pan-x"
          >
            {recommendedItems.map((rec, idx) => (
              <div
                key={`rec-${rec.id || rec.malId || idx}`}
                className="w-[122px] xs:w-[132px] sm:w-[148px] md:w-[162px] shrink-0"
              >
                <AnimeCard anime={rec} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. CREDITS & METADATA SECTION (Director, Studio, Format, Episodes, Status, Season/Year, Duration, Genres, Synopsis) */}
      <section
        aria-label="Anime Info and Credits"
        className="bg-[#0a0d14]/70 border border-white/10 backdrop-blur-md rounded-2xl p-5 sm:p-6 space-y-5 shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <h3 className="text-base sm:text-lg font-black text-white tracking-tight flex items-center gap-2">
            <Info size={18} className="text-[#00e5ff]" />
            <span>Anime Info &amp; Credits</span>
          </h3>
          {anime?.rating && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-yellow-400/10 border border-yellow-400/30 text-yellow-400 text-xs font-black">
              <Star size={12} fill="currentColor" />
              {anime.rating}
            </span>
          )}
        </div>

        {/* Structured Credits & Specs Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-[#060913]/80 border border-white/[0.06] rounded-xl p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <UserCheck size={12} className="text-[#00e5ff]" />
              Director
            </span>
            <p className="text-xs sm:text-sm font-bold text-white truncate" title={directorDisplay}>
              {directorDisplay}
            </p>
          </div>

          <div className="bg-[#060913]/80 border border-white/[0.06] rounded-xl p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Clapperboard size={12} className="text-[#00e5ff]" />
              Studio
            </span>
            <p className="text-xs sm:text-sm font-bold text-white truncate" title={studiosDisplay}>
              {studiosDisplay}
            </p>
          </div>

          <div className="bg-[#060913]/80 border border-white/[0.06] rounded-xl p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Tv size={12} className="text-[#00e5ff]" />
              Format / Type
            </span>
            <p className="text-xs sm:text-sm font-bold text-[#00e5ff] truncate">
              {formatDisplay}
            </p>
          </div>

          <div className="bg-[#060913]/80 border border-white/[0.06] rounded-xl p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Film size={12} className="text-[#00e5ff]" />
              Total Episodes
            </span>
            <p className="text-xs sm:text-sm font-bold text-white truncate">
              {isMovie ? 'Full Movie' : (resolvedEpisodes ? `${resolvedEpisodes} Episodes` : 'Ongoing')}
            </p>
          </div>

          <div className="bg-[#060913]/80 border border-white/[0.06] rounded-xl p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Status
            </span>
            <p className="text-xs sm:text-sm font-bold text-emerald-400 truncate">
              {statusDisplay}
            </p>
          </div>

          <div className="bg-[#060913]/80 border border-white/[0.06] rounded-xl p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Calendar size={12} className="text-[#00e5ff]" />
              Season / Year
            </span>
            <p className="text-xs sm:text-sm font-bold text-white truncate" title={String(seasonYearDisplay)}>
              {seasonYearDisplay}
            </p>
          </div>

          <div className="bg-[#060913]/80 border border-white/[0.06] rounded-xl p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Clock size={12} className="text-[#00e5ff]" />
              Duration
            </span>
            <p className="text-xs sm:text-sm font-bold text-white truncate">
              {durationDisplay}
            </p>
          </div>

          <div className="bg-[#060913]/80 border border-white/[0.06] rounded-xl p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Star size={12} className="text-yellow-400" />
              Rating
            </span>
            <p className="text-xs sm:text-sm font-bold text-yellow-400 truncate">
              {ratingDisplay}
            </p>
          </div>
        </div>

        {/* Genres */}
        {genreList.length > 0 && (
          <div className="space-y-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 block">
              Genres
            </span>
            <div className="flex flex-wrap gap-2">
              {genreList.map((g: string) => (
                <Link
                  key={`credit-genre-${g}`}
                  to={`/search?genre=${encodeURIComponent(g)}`}
                  className="px-3 py-1 rounded-lg bg-[#0d1630]/80 hover:bg-[#15234a] border border-blue-500/20 hover:border-[#00d2ff]/50 text-xs font-bold text-zinc-200 hover:text-white transition-colors"
                >
                  {g}
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Synopsis / Description */}
        <div className="space-y-2 pt-1 border-t border-white/5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
            <BookOpen size={12} className="text-[#00e5ff]" />
            Synopsis
          </span>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed whitespace-pre-wrap">
            {synopsisText}
          </p>
        </div>
      </section>
    </div>
  );
}

export default AnimeLowerSections;
