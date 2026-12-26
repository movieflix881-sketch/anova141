import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Film, Loader2, Star } from 'lucide-react';
import { sanitizePosterUrl } from '../lib/api';

export interface SearchResultDropdownProps {
  items: any[];
  loading: boolean;
  onSelect: (item: any) => void;
  onMoreResults: () => void;
  theme?: 'blue' | 'purple';
  className?: string;
}

function getCandidatePosters(item: any): string[] {
  const candidates: string[] = [];
  const pushUnique = (val: unknown) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!trimmed) return;
    const clean = sanitizePosterUrl(trimmed, item?.englishTitle || item?.title, item?.anilistId || item?.id) || trimmed;
    if (!clean || clean.startsWith('data:image/svg') || clean.includes('/default.')) return;
    if (!candidates.includes(clean)) candidates.push(clean);
  };

  pushUnique(item?.poster);
  if (Array.isArray(item?.posterCandidates)) {
    for (const c of item.posterCandidates) pushUnique(c);
  }
  pushUnique(item?.image);
  pushUnique(item?.coverImage?.extraLarge);
  pushUnique(item?.coverImage?.large);
  pushUnique(item?.coverImage?.medium);
  pushUnique(item?.malImage);
  return candidates;
}

function DropdownPosterThumb({
  item,
  badgeType,
  isPurple,
}: {
  item: any;
  badgeType: string;
  isPurple: boolean;
}) {
  const posters = useMemo(() => getCandidatePosters(item), [item]);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [posters.join('|')]);

  const currentSrc = posters[idx] || '';

  return (
    <div
      className={`w-12 h-[68px] sm:w-[52px] sm:h-[74px] rounded-lg shrink-0 overflow-hidden relative flex flex-col items-center justify-center border shadow-md ${
        isPurple
          ? 'bg-gradient-to-br from-[#1d1444] via-[#130d2f] to-[#0a081b] border-purple-500/30'
          : 'bg-gradient-to-br from-[#13224a] via-[#0b1430] to-[#070d1f] border-blue-500/30'
      }`}
    >
      {currentSrc ? (
        <img
          src={currentSrc}
          alt={item?.englishTitle || item?.title || 'Anime'}
          referrerPolicy="no-referrer"
          decoding="async"
          loading="eager"
          onError={() => setIdx((prev) => prev + 1)}
          className="w-full h-full object-cover transition-transform duration-200 group-hover/row:scale-105"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1 px-1 text-center">
          <Film size={14} className={isPurple ? 'text-purple-300/75' : 'text-cyan-300/75'} />
          <span
            className={`text-[8px] font-black uppercase tracking-wider ${
              isPurple ? 'text-purple-200/80' : 'text-blue-200/80'
            }`}
          >
            {badgeType}
          </span>
        </div>
      )}
    </div>
  );
}

export function SearchResultDropdown({
  items,
  loading,
  onSelect,
  onMoreResults,
  theme = 'blue',
  className = '',
}: SearchResultDropdownProps) {
  const isPurple = theme === 'purple';

  return (
    <div
      className={`overflow-hidden backdrop-blur-2xl shadow-[0_20px_54px_rgba(0,0,0,0.82)] ${
        isPurple
          ? 'bg-[#120d2b]/95 border border-purple-500/30 rounded-2xl'
          : 'bg-[#091124]/95 border border-blue-400/30 rounded-2xl'
      } ${className}`}
    >
      <div
        className={`px-4 py-2 border-b flex items-center justify-between ${
          isPurple ? 'border-purple-500/15' : 'border-blue-500/15'
        }`}
      >
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
            Results
          </span>
          {items.length > 0 && (
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                isPurple ? 'bg-purple-500/15 text-purple-300' : 'bg-[#00d2ff]/15 text-[#00d2ff]'
              }`}
            >
              {items.length}
            </span>
          )}
        </div>
        {loading && (
          <Loader2
            size={13}
            className={`animate-spin ${isPurple ? 'text-[#a855f7]' : 'text-[#00d2ff]'}`}
          />
        )}
      </div>

      {loading && items.length === 0 ? (
        <div className="p-2.5 space-y-2">
          {[0, 1, 2].map((skeletonIdx) => (
            <div
              key={skeletonIdx}
              className={`flex items-center gap-3 p-2 rounded-xl animate-pulse ${
                isPurple ? 'bg-[#19113b]/70' : 'bg-[#0d1834]/70'
              }`}
            >
              <div className="w-12 h-[68px] rounded-lg bg-white/10 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-3/4 rounded bg-white/10" />
                <div className="h-2.5 w-1/2 rounded bg-white/10" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length > 0 ? (
        <div
          className={`max-h-[360px] overflow-y-auto divide-y ${
            isPurple ? 'divide-purple-500/10' : 'divide-blue-500/10'
          }`}
        >
          {items.map((item: any, idx: number) => {
            const rawType = String(item.format || item.type || 'TV').toUpperCase();
            const badgeType =
              rawType === 'SERIES'
                ? 'TV'
                : rawType === 'TV_SHORT'
                ? 'SHORT'
                : ['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', 'MUSIC'].includes(rawType)
                ? rawType
                : 'TV';

            const displayTitle = String(item.englishTitle || item.title || '').trim() || 'Untitled';
            const altSub =
              item.japaneseTitle && item.japaneseTitle !== displayTitle
                ? item.japaneseTitle
                : item.romajiTitle && item.romajiTitle !== displayTitle
                ? item.romajiTitle
                : '';

            const hasSub =
              item.subAvailable === true ||
              item.sub === true ||
              Number(item.subCount) > 0 ||
              Number(item.episodes?.sub) > 0;
            const hasDub = Boolean(
              item.dubAvailable === true ||
                item.dub === true ||
                Number(item.dub_count) > 0 ||
                Number(item.dubCount) > 0 ||
                Number(item.episodes?.dub) > 0
            );
            const hasHindi = Boolean(
              item.hindiAvailable === true || /hindi|multi/i.test(String(item.language || ''))
            );
            const trackLabel = hasHindi
              ? 'MULTI'
              : hasSub && hasDub
              ? 'SUB / DUB'
              : hasDub
              ? 'DUB'
              : hasSub
              ? 'SUB'
              : '';

            const epCount = Number(
              item.totalEpisodes ||
                (typeof item.episodes === 'number' ? item.episodes : item.episodes?.total) ||
                item.subCount ||
                0
            );
            const numericScore = Number(item.rating || item.score || 0);
            const ratingLabel = Number.isFinite(numericScore) && numericScore > 0 ? numericScore.toFixed(1) : '';

            return (
              <button
                key={`${item.id}-${idx}`}
                type="button"
                onClick={() => onSelect(item)}
                className={`group/row w-full text-left px-3.5 py-2.5 transition-colors flex items-center gap-3.5 cursor-pointer ${
                  isPurple ? 'hover:bg-[#1e1347]' : 'hover:bg-[#132046]'
                }`}
              >
                <DropdownPosterThumb item={item} badgeType={badgeType} isPurple={isPurple} />

                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] sm:text-sm font-bold text-white line-clamp-1 leading-snug">
                    {displayTitle}
                  </p>

                  {altSub && (
                    <p className="text-[11px] text-zinc-400 truncate mt-0.5">{altSub}</p>
                  )}

                  <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                    <span
                      className={`text-[9.5px] font-extrabold px-1.5 py-0.5 rounded uppercase shrink-0 ${
                        isPurple
                          ? 'bg-[#a855f7]/20 text-[#c084fc]'
                          : 'bg-[#00d2ff]/15 text-[#00d2ff]'
                      }`}
                    >
                      {badgeType}
                    </span>
                    {item.year ? (
                      <span className="text-[10.5px] text-zinc-400 font-semibold">{item.year}</span>
                    ) : null}
                    {epCount > 0 ? (
                      <span className="text-[10.5px] text-zinc-400 font-semibold">
                        • {epCount} EP
                      </span>
                    ) : null}
                    {ratingLabel ? (
                      <span className="inline-flex items-center gap-0.5 text-[10.5px] text-amber-300 font-bold">
                        <Star size={10} className="fill-amber-300 text-amber-300" />
                        {ratingLabel}
                      </span>
                    ) : null}
                    {trackLabel ? (
                      <span className="text-[9px] bg-white/10 text-zinc-200 font-bold px-1.5 py-0.5 rounded uppercase">
                        {trackLabel}
                      </span>
                    ) : null}
                  </div>
                </div>

                <ChevronRight
                  size={15}
                  className="text-zinc-500 group-hover/row:text-white group-hover/row:translate-x-0.5 transition-all shrink-0"
                />
              </button>
            );
          })}
        </div>
      ) : (
        <div className="py-6 text-center text-sm font-semibold text-zinc-400">
          No results found
        </div>
      )}

      <button
        type="button"
        onClick={onMoreResults}
        className={`w-full py-2.5 px-4 border-t text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
          isPurple
            ? 'bg-[#1a113b] hover:bg-[#231750] border-purple-500/20 text-[#00e5ff]'
            : 'bg-[#0f1a38] hover:bg-[#16254e] border-blue-500/20 text-[#00d2ff]'
        }`}
      >
        <span>More results</span>
        <ChevronRight size={14} />
      </button>
    </div>
  );
}
export default SearchResultDropdown;
