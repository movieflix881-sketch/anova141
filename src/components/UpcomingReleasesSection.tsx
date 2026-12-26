import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  Play,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  fetchUpcomingReleases,
  formatCountdownDhaka,
  getVerifiedFallbackUpcomingReleases,
  UpcomingReleaseItem,
  UpcomingReleaseType,
} from '../lib/upcomingReleases';

type FilterTab = 'All' | UpcomingReleaseType;

const FILTER_TABS: FilterTab[] = ['All', 'Anime Series', 'New Season', 'Movie'];

function sendYouTubeCommand(iframe: HTMLIFrameElement | null, func: string) {
  if (!iframe || !iframe.contentWindow) return;
  try {
    iframe.contentWindow.postMessage(
      JSON.stringify({ event: 'command', func, args: [] }),
      '*'
    );
  } catch {}
}

function buildCleanYouTubeBackgroundSrc(trailerId: string): string {
  const params = new URLSearchParams({
    enablejsapi: '1',
    disablekb: '1',
    controls: '0',
    rel: '0',
    iv_load_policy: '3',
    cc_load_policy: '0',
    playsinline: '1',
    showinfo: '0',
    modestbranding: '1',
    fs: '0',
    mute: '1',
    autoplay: '1',
    loop: '1',
    playlist: trailerId,
  });
  if (typeof window !== 'undefined' && window.location?.origin) {
    params.set('origin', window.location.origin);
  }
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(trailerId)}?${params.toString()}`;
}

function LiveDhakaCountdown({
  targetMs,
  isToday,
}: {
  targetMs: number | null;
  isToday: boolean;
}) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!targetMs || targetMs <= Date.now()) return;
    const iv = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(iv);
  }, [targetMs]);

  if (isToday && !targetMs) {
    return (
      <span
        data-testid="upcoming-countdown"
        className="text-xs font-semibold text-[#00d2ff] tabular-nums whitespace-nowrap shrink-0"
      >
        Releases Today
      </span>
    );
  }

  const parts = formatCountdownDhaka(targetMs, nowMs);
  if (!parts) return null;

  return (
    <span
      data-testid="upcoming-countdown"
      className="font-mono text-xs font-semibold text-[#00d2ff] tabular-nums whitespace-nowrap shrink-0"
      title="Countdown in Asia/Dhaka (UTC+6)"
    >
      {parts.formatted}
    </span>
  );
}

interface UpcomingCardProps {
  item: UpcomingReleaseItem;
  index: number;
  isPlaying: boolean;
  isVideoVisible: boolean;
  isMuted: boolean;
  embedError: boolean;
  onPlay: (item: UpcomingReleaseItem) => void;
  onStop: () => void;
  onToggleMute: (item: UpcomingReleaseItem) => void;
  onIframeLoad: (item: UpcomingReleaseItem, el: HTMLIFrameElement) => void;
  iframeRef: (el: HTMLIFrameElement | null) => void;
}

const UpcomingReleaseCard = React.memo(function UpcomingReleaseCard({
  item,
  index,
  isPlaying,
  isVideoVisible,
  isMuted,
  embedError,
  onPlay,
  onStop,
  onToggleMute,
  onIframeLoad,
  iframeRef,
}: UpcomingCardProps) {
  const imgCandidates = useMemo(() => {
    const list: string[] = [];
    if (item.banner) list.push(item.banner);
    list.push(`https://i.ytimg.com/vi/${item.trailerId}/maxresdefault.jpg`);
    list.push(`https://i.ytimg.com/vi/${item.trailerId}/hqdefault.jpg`);
    if (item.fallbackPoster) list.push(item.fallbackPoster);
    return Array.from(new Set(list));
  }, [item.banner, item.trailerId, item.fallbackPoster]);

  const [imgIndex, setImgIndex] = useState(0);
  const [posterError, setPosterError] = useState(false);

  const currentBgSrc = imgCandidates[imgIndex] || '';
  const isPosterFallback = currentBgSrc === item.fallbackPoster && Boolean(item.fallbackPoster);

  const handleImgError = () => {
    if (imgIndex < imgCandidates.length - 1) {
      setImgIndex((i) => i + 1);
    }
  };

  const embedSrc = useMemo(
    () => buildCleanYouTubeBackgroundSrc(item.trailerId),
    [item.trailerId]
  );

  return (
    <article
      data-testid={`upcoming-card-${item.anilistId}`}
      className="w-[85vw] max-w-[340px] sm:w-[356px] sm:max-w-none lg:w-[388px] shrink-0 snap-start rounded-2xl overflow-hidden bg-[#0b1326]/95 border border-white/10 hover:border-[#00d2ff]/45 transition-colors duration-200 flex flex-col"
    >
      {/* 16:9 Landscape Trailer / Key Visual Stage */}
      <div className="relative aspect-video w-full bg-[#060a14] overflow-hidden">
        {/* Keep visual poster underneath at z-0 so there is never a black flash or YouTube pre-play screen */}
        {currentBgSrc ? (
          <img
            src={currentBgSrc}
            alt={`${item.title} official visual`}
            width={640}
            height={360}
            referrerPolicy="no-referrer"
            loading={index < 3 ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={index === 0 ? 'high' : undefined}
            onError={handleImgError}
            onLoad={(e) => {
              const el = e.currentTarget;
              if (
                currentBgSrc.includes('maxresdefault.jpg') &&
                el.naturalWidth > 0 &&
                el.naturalWidth <= 120 &&
                imgIndex < imgCandidates.length - 1
              ) {
                setImgIndex((i) => i + 1);
              }
            }}
            className={`absolute inset-0 w-full h-full object-cover z-0 ${
              isPosterFallback ? 'object-top' : 'object-center'
            } ${!isPlaying ? 'transition-transform duration-300 group-hover:scale-[1.03]' : ''}`}
          />
        ) : (
          <div className="absolute inset-0 w-full h-full bg-gradient-to-br from-[#0f1c38] to-[#060a14] flex flex-col items-center justify-center p-4 text-center z-0">
            <Film size={24} className="text-[#00d2ff]/70 mb-2" />
            <span className="text-xs font-semibold text-zinc-200 line-clamp-2">{item.title}</span>
          </div>
        )}

        {isPlaying && !embedError ? (
          <>
            {/* Oversized 16:9 centered crop + pointer-events-none (youtube-background pattern) hides all YT watermarks, logos & chrome */}
            <iframe
              ref={iframeRef}
              key={`upcoming-trailer-${item.id}`}
              src={embedSrc}
              title={`${item.title} — Official Trailer`}
              allow="autoplay; encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={(e) => onIframeLoad(item, e.currentTarget)}
              className={`z-10 border-0 bg-transparent absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%+224px)] h-[calc(100%+126px)] pointer-events-none transition-opacity duration-300 ${
                isVideoVisible ? 'opacity-100' : 'opacity-0'
              }`}
            />
            {!isVideoVisible && (
              <div className="absolute inset-0 z-[12] flex items-center justify-center pointer-events-none bg-black/20">
                <span className="w-8 h-8 rounded-full border-2 border-[#00d2ff]/35 border-t-[#00d2ff] animate-spin" />
              </div>
            )}
            <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onToggleMute(item)}
                aria-label={isMuted ? `Unmute trailer for ${item.title}` : `Mute trailer for ${item.title}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-black/80 hover:bg-black text-white text-xs font-medium border border-white/15 backdrop-blur-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isMuted ? (
                  <VolumeX size={12} className="text-[#00d2ff]" />
                ) : (
                  <Volume2 size={12} className="text-[#00d2ff]" />
                )}
                <span>{isMuted ? 'Sound' : 'Mute'}</span>
              </button>
              <button
                type="button"
                onClick={onStop}
                aria-label={`Stop trailer for ${item.title}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/80 hover:bg-black text-white text-xs font-medium border border-white/15 backdrop-blur-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Square size={11} className="fill-current" />
                <span>Stop</span>
              </button>
            </div>
          </>
        ) : (
          <div className="relative w-full h-full group z-10">
            <div className="absolute inset-0 bg-gradient-to-t from-[#060a14]/90 via-black/25 to-transparent pointer-events-none" />

            {!posterError && item.fallbackPoster && (
              <div className="absolute left-3 bottom-2.5 w-11 h-16 rounded-lg overflow-hidden border border-white/20 bg-[#060a14] shadow-lg pointer-events-none">
                <img
                  src={item.fallbackPoster}
                  alt=""
                  width={44}
                  height={64}
                  referrerPolicy="no-referrer"
                  loading={index < 3 ? 'eager' : 'lazy'}
                  decoding="async"
                  onError={() => setPosterError(true)}
                  className="w-full h-full object-cover object-top"
                />
              </div>
            )}

            {embedError ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-black/75">
                <p className="text-xs text-zinc-200 mb-2">
                  This trailer cannot be embedded inline by the publisher.
                </p>
                <a
                  href={item.trailerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#00d2ff] text-[#050812] text-xs font-semibold hover:bg-[#38dcff] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Watch on YouTube</span>
                  <ExternalLink size={13} />
                </a>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onPlay(item)}
                aria-label={`Play official trailer for ${item.title}`}
                className="absolute inset-0 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00d2ff]"
              >
                <span className="w-13 h-13 sm:w-14 sm:h-14 rounded-full bg-black/70 group-hover:bg-[#00d2ff] text-white group-hover:text-[#050812] border border-white/30 group-hover:border-[#00d2ff] flex items-center justify-center shadow-xl transition-all duration-200 group-hover:scale-105">
                  <Play size={22} className="fill-current ml-0.5" />
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Unboxed Clean Card Metadata */}
      <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between gap-2.5">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-zinc-400 truncate">
            <span className="font-semibold text-[#00d2ff] shrink-0">{item.releaseType}</span>
            {item.studio && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{item.studio}</span>
              </>
            )}
          </div>

          <h3
            title={item.title}
            className="text-sm sm:text-[15px] font-bold text-white leading-snug line-clamp-1"
          >
            {item.title}
          </h3>
        </div>

        {/* Release Date (Asia/Dhaka) & Conditional Countdown */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/8 text-xs">
          <div className="min-w-0 flex items-center gap-1.5 text-zinc-300 truncate">
            <CalendarClock size={13} className="text-zinc-400 shrink-0" />
            <span className="truncate" title={item.dateInfo.statusLabel}>
              {item.dateInfo.displayDate}
            </span>
            {!item.dateInfo.isConfirmed && item.dateInfo.precision !== 'tba' && (
              <span className="text-zinc-400 shrink-0">· Est.</span>
            )}
          </div>

          {item.dateInfo.precision === 'exact' && item.dateInfo.isConfirmed && (
            <LiveDhakaCountdown
              targetMs={item.dateInfo.targetMs}
              isToday={item.dateInfo.isToday}
            />
          )}
        </div>
      </div>
    </article>
  );
});

export const UpcomingReleasesSection = React.memo(function UpcomingReleasesSection() {
  const [items, setItems] = useState<UpcomingReleaseItem[]>(() =>
    getVerifiedFallbackUpcomingReleases()
  );
  const [activeFilter, setActiveFilter] = useState<FilterTab>('All');
  const [activeTrailerId, setActiveTrailerId] = useState<string | null>(null);
  const [mutedMap, setMutedMap] = useState<Record<string, boolean>>({});
  const [videoVisibleMap, setVideoVisibleMap] = useState<Record<string, boolean>>({});
  const [embedErrors, setEmbedErrors] = useState<Record<string, boolean>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const activeStateRef = useRef<Record<string, number>>({});
  const receivedYtHandshakeRef = useRef<Record<string, boolean>>({});
  const autoplayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    fetchUpcomingReleases()
      .then((liveItems) => {
        if (active && liveItems.length > 0) {
          setItems(liveItems);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const clearAutoplayTimer = useCallback(() => {
    if (autoplayTimerRef.current) {
      clearTimeout(autoplayTimerRef.current);
      autoplayTimerRef.current = null;
    }
    if (revealTimeoutRef.current) {
      clearTimeout(revealTimeoutRef.current);
      revealTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => clearAutoplayTimer, [clearAutoplayTimer]);

  // Listen directly to YouTube official embed postMessage events (initialDelivery, infoDelivery, onStateChange, onError)
  useEffect(() => {
    const markCardPlaying = (cardId: string) => {
      clearAutoplayTimer();
      setVideoVisibleMap((prev) => (prev[cardId] ? prev : { ...prev, [cardId]: true }));
    };

    const handleMessage = (ev: MessageEvent) => {
      if (!ev.origin.includes('youtube')) return;
      let data: any = ev.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== 'object') return;

      const cardId = typeof data.id === 'string' && data.id.startsWith('upcoming-')
        ? data.id
        : activeTrailerId;
      if (!cardId) return;

      receivedYtHandshakeRef.current[cardId] = true;

      if (
        (data.event === 'infoDelivery' || data.event === 'initialDelivery') &&
        data.info &&
        typeof data.info === 'object'
      ) {
        if (typeof data.info.playerState === 'number') {
          activeStateRef.current[cardId] = data.info.playerState;
          if (data.info.playerState === 1) {
            markCardPlaying(cardId);
          }
        }
        if (typeof data.info.currentTime === 'number' && data.info.currentTime > 0.05) {
          markCardPlaying(cardId);
        }
        if (typeof data.info.muted === 'boolean') {
          setMutedMap((prev) => ({ ...prev, [cardId]: data.info.muted }));
        }
      } else if (data.event === 'onReady') {
        const iframe = iframeRefs.current[cardId];
        sendYouTubeCommand(iframe, 'mute');
        sendYouTubeCommand(iframe, 'playVideo');
      } else if (data.event === 'onStateChange' && typeof data.info === 'number') {
        activeStateRef.current[cardId] = data.info;
        if (data.info === 1) {
          markCardPlaying(cardId);
        }
      } else if (data.event === 'onError') {
        clearAutoplayTimer();
        setVideoVisibleMap((prev) => ({ ...prev, [cardId]: false }));
        setEmbedErrors((prev) => ({ ...prev, [cardId]: true }));
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [activeTrailerId, clearAutoplayTimer]);

  const stopPreviousTrailer = useCallback(
    (prevId: string | null) => {
      clearAutoplayTimer();
      if (!prevId) return;
      setVideoVisibleMap((prev) => (prev[prevId] ? { ...prev, [prevId]: false } : prev));
      sendYouTubeCommand(iframeRefs.current[prevId], 'pauseVideo');
    },
    [clearAutoplayTimer]
  );

  const handlePlayTrailer = useCallback(
    (item: UpcomingReleaseItem) => {
      activeStateRef.current[item.id] = -1;
      receivedYtHandshakeRef.current[item.id] = false;
      setMutedMap((prev) => ({ ...prev, [item.id]: true }));
      setVideoVisibleMap((prev) => ({ ...prev, [item.id]: false }));
      setActiveTrailerId((prevId) => {
        if (prevId && prevId !== item.id) {
          stopPreviousTrailer(prevId);
        }
        return item.id;
      });
    },
    [stopPreviousTrailer]
  );

  const handleStopTrailer = useCallback(() => {
    setActiveTrailerId((prevId) => {
      stopPreviousTrailer(prevId);
      return null;
    });
  }, [stopPreviousTrailer]);

  const handleIframeLoad = useCallback(
    (item: UpcomingReleaseItem, el: HTMLIFrameElement) => {
      const sendHandshake = () => {
        try {
          el.contentWindow?.postMessage(
            JSON.stringify({ event: 'listening', id: item.id, channel: 'widget' }),
            '*'
          );
        } catch {}
      };
      sendHandshake();

      clearAutoplayTimer();
      autoplayTimerRef.current = setTimeout(() => {
        if (activeStateRef.current[item.id] !== 1) {
          sendHandshake();
          sendYouTubeCommand(el, 'mute');
          sendYouTubeCommand(el, 'playVideo');
        }
      }, 450);

      // Reveal clean cropped stream after brief warm-up if sandbox suppresses postMessage status
      revealTimeoutRef.current = setTimeout(() => {
        const st = activeStateRef.current[item.id];
        if (st === 1 || !receivedYtHandshakeRef.current[item.id]) {
          setVideoVisibleMap((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: true }));
        } else if (st !== 1) {
          sendYouTubeCommand(el, 'mute');
          sendYouTubeCommand(el, 'playVideo');
        }
      }, 1500);
    },
    [clearAutoplayTimer]
  );

  const handleToggleMute = useCallback((item: UpcomingReleaseItem) => {
    const iframe = iframeRefs.current[item.id];
    setMutedMap((prev) => {
      const nextMuted = !(prev[item.id] ?? true);
      sendYouTubeCommand(iframe, nextMuted ? 'mute' : 'unMute');
      return { ...prev, [item.id]: nextMuted };
    });
  }, []);

  const filteredItems = useMemo(() => {
    if (activeFilter === 'All') return items;
    return items.filter((item) => item.releaseType === activeFilter);
  }, [items, activeFilter]);

  const availableTabs = useMemo(() => {
    const typesPresent = new Set(items.map((it) => it.releaseType));
    return FILTER_TABS.filter((tab) => tab === 'All' || typesPresent.has(tab));
  }, [items]);

  const handleFilterChange = (tab: FilterTab) => {
    if (activeTrailerId) {
      const stillVisible =
        tab === 'All' || items.some((it) => it.id === activeTrailerId && it.releaseType === tab);
      if (!stillVisible) {
        stopPreviousTrailer(activeTrailerId);
        setActiveTrailerId(null);
      }
    }
    setActiveFilter(tab);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
  };

  const scrollTrack = (direction: 'left' | 'right') => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const step = Math.max(320, Math.round(el.clientWidth * 0.78));
    el.scrollBy({ left: direction === 'left' ? -step : step, behavior: 'smooth' });
  };

  if (items.length === 0) return null;

  return (
    <section
      id="sec-upcoming-releases"
      data-testid="upcoming-releases-section"
      aria-label="Upcoming Releases"
      className="py-4 border-b border-white/[0.08]"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3.5 px-1">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-white tracking-tight flex items-center gap-2">
            <CalendarClock size={18} className="text-[#00d2ff] shrink-0" />
            <span>Upcoming Releases</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Official trailers & verified release schedules (Asia/Dhaka)
          </p>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2">
          {availableTabs.length > 2 && (
            <div
              role="tablist"
              aria-label="Filter upcoming releases by type"
              className="flex items-center gap-1 p-1 bg-[#0b1326] border border-white/10 rounded-xl overflow-x-auto scrollbar-none"
            >
              {availableTabs.map((tab) => {
                const selected = activeFilter === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => handleFilterChange(tab)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      selected
                        ? 'bg-[#00d2ff] text-[#050812] font-semibold'
                        : 'text-zinc-300 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {tab}
                  </button>
                );
              })}
            </div>
          )}

          <div className="hidden md:flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => scrollTrack('left')}
              aria-label="Scroll upcoming releases left"
              className="w-8 h-8 rounded-lg bg-[#0b1326] hover:bg-white/10 border border-white/10 text-zinc-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => scrollTrack('right')}
              aria-label="Scroll upcoming releases right"
              className="w-8 h-8 rounded-lg bg-[#0b1326] hover:bg-white/10 border border-white/10 text-zinc-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        className="flex gap-3.5 sm:gap-4 overflow-x-auto scrollbar-none scroll-smooth snap-x snap-mandatory pb-2 touch-pan-x"
      >
        {filteredItems.map((item, idx) => (
          <UpcomingReleaseCard
            key={item.id}
            item={item}
            index={idx}
            isPlaying={activeTrailerId === item.id}
            isVideoVisible={Boolean(videoVisibleMap[item.id])}
            isMuted={mutedMap[item.id] ?? true}
            embedError={Boolean(embedErrors[item.id])}
            onPlay={handlePlayTrailer}
            onStop={handleStopTrailer}
            onToggleMute={handleToggleMute}
            onIframeLoad={handleIframeLoad}
            iframeRef={(el) => {
              iframeRefs.current[item.id] = el;
            }}
          />
        ))}
      </div>
    </section>
  );
});

export default UpcomingReleasesSection;
