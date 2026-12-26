import React, { useState, useEffect } from 'react';
import {
  Subtitles,
  Mic,
  Headphones,
  Download,
  RefreshCw,
  ShieldAlert,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { cn } from '../lib/utils';

export interface DubFilterOption {
  category: string;
  label: string;
  fullLabel: string;
  items: any[];
}

export interface ServerEntryItem {
  srvItem: any;
  displayLabel: string;
}

export interface ServerSectionGroup {
  key: string;
  label: string;
  entries: ServerEntryItem[];
  emptyText: string;
}

export interface ServerAudioTrackButton {
  key: string;
  label: string;
  isActive: boolean;
  onSelect: () => void;
}

export interface PlayerAudioServerSwitcherProps {
  episode: number;
  audio: 'sub' | 'dub' | 'raw';
  hasSubAvailable: boolean;
  hasDubAvailable: boolean;
  hasRawAvailable?: boolean;
  onSelectSub: () => void;
  onSelectDub: () => void;
  onSelectRaw?: () => void;
  // Active server's actual available audio tracks
  activeServerName?: string;
  activeServerAudioTracks: ServerAudioTrackButton[];
  // Dub language quick-filter bar
  dubFilterOptions: DubFilterOption[];
  activeDubFilter: string;
  onSelectDubFilter: (category: string) => void;
  // Server sections & downloads
  sections: ServerSectionGroup[];
  selectedServerId: string;
  switchingServerId: string | null;
  switchingProviderId: string | null;
  switchingAudioLang: string | null;
  showAllEmbeds: boolean;
  onToggleShowAllEmbeds: () => void;
  onSelectServer: (srvItem: any) => void;
  resolveServerDownloadUrl: (srvItem: any) => string | null;
  standaloneDownloads: any[];
  getSafeDownloadUrl: (url?: string | null) => string | null;
  isLoadingServers: boolean;
  hasServersPayload: boolean;
  serverSwitchError: {
    providerId: string;
    label: string;
    error: string;
    availableLanguages?: string[];
  } | null;
  audioSwitchError: string | null;
  onRetryFailedServer: () => void;
  onDismissServerError: () => void;
  onSwitchToSubFallback?: () => void;
}

export const PlayerAudioServerSwitcher: React.FC<PlayerAudioServerSwitcherProps> = ({
  episode,
  audio,
  hasSubAvailable,
  hasDubAvailable,
  hasRawAvailable = false,
  onSelectSub,
  onSelectDub,
  onSelectRaw,
  activeServerName,
  activeServerAudioTracks,
  dubFilterOptions,
  activeDubFilter,
  onSelectDubFilter,
  sections,
  selectedServerId,
  switchingServerId,
  switchingProviderId,
  switchingAudioLang,
  showAllEmbeds,
  onToggleShowAllEmbeds,
  onSelectServer,
  resolveServerDownloadUrl,
  standaloneDownloads,
  getSafeDownloadUrl,
  isLoadingServers,
  hasServersPayload,
  serverSwitchError,
  audioSwitchError,
  onRetryFailedServer,
  onDismissServerError,
  onSwitchToSubFallback,
}) => {
  const showSubButton = !hasServersPayload || hasSubAvailable || audio === 'sub';
  const showDubButton = !hasServersPayload || hasDubAvailable || audio === 'dub';
  const showRawButton = Boolean(onSelectRaw) && (hasRawAvailable || audio === 'raw');
  const isBusy = Boolean(switchingProviderId || switchingServerId || switchingAudioLang);
  const [isDubSectionsCollapsed, setIsDubSectionsCollapsed] = useState(false);

  useEffect(() => {
    if (audio !== 'dub') {
      setIsDubSectionsCollapsed(false);
    }
  }, [audio]);

  return (
    <div className="bg-transparent sm:bg-[#090b0f] sm:border sm:border-white/[0.08] sm:rounded-xl pt-2 pb-1 sm:p-4 space-y-3.5">
      {/* 1. Header + Actual SUB / DUB / RAW Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-[15px] sm:text-base font-semibold text-white tracking-tight whitespace-nowrap">
            Servers
          </h3>
          {activeServerName && (
            <span className="text-xs text-zinc-400 truncate hidden sm:inline">
              · {activeServerName}
            </span>
          )}
        </div>

        <div className="inline-flex items-center bg-[#0c0e13] border border-white/[0.12] rounded-xl p-1 gap-0.5 shrink-0">
          {showSubButton && (
            <button
              type="button"
              data-testid="servers-toggle-sub"
              disabled={!hasSubAvailable && hasServersPayload && audio !== 'sub'}
              onClick={onSelectSub}
              className={cn(
                'min-h-[34px] px-3 py-1 rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0',
                audio === 'sub'
                  ? 'bg-white text-black font-semibold shadow-sm'
                  : 'bg-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04] font-medium'
              )}
            >
              <Subtitles size={13} />
              <span>Sub</span>
            </button>
          )}
          {showDubButton && (
            <button
              type="button"
              data-testid="servers-toggle-dub"
              disabled={!hasDubAvailable && hasServersPayload && audio !== 'dub'}
              onClick={onSelectDub}
              className={cn(
                'min-h-[34px] px-3 py-1 rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0',
                audio === 'dub'
                  ? 'bg-white text-black font-semibold shadow-sm'
                  : 'bg-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04] font-medium'
              )}
            >
              <Mic size={13} />
              <span>Dub</span>
            </button>
          )}
          {showRawButton && (
            <button
              type="button"
              data-testid="servers-toggle-raw"
              disabled={!hasRawAvailable && hasServersPayload && audio !== 'raw'}
              onClick={onSelectRaw}
              className={cn(
                'min-h-[34px] px-3 py-1 rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0',
                audio === 'raw'
                  ? 'bg-white text-black font-semibold shadow-sm'
                  : 'bg-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04] font-medium'
              )}
            >
              <span>Raw</span>
            </button>
          )}
          {hasServersPayload && !hasDubAvailable && !hasRawAvailable && audio === 'sub' && (
            <span className="px-2 text-[11px] text-zinc-500 whitespace-nowrap">
              Sub only
            </span>
          )}
        </div>
      </div>

      {/* 2. Per-Server Actual Audio Track Selector (only shown when server/source exposes 2+ real audio tracks) */}
      {activeServerAudioTracks.length > 1 && (
        <div
          data-testid="server-audio-tracks-strip"
          className="flex flex-col sm:flex-row sm:items-center gap-2 pt-0.5 pb-3 border-b border-white/[0.08]"
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 whitespace-nowrap shrink-0">
            <Headphones size={13} className="text-zinc-300" />
            <span>Audio Track</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {activeServerAudioTracks.map((trk) => (
              <button
                key={`srv-aud-trk-${trk.key}`}
                type="button"
                data-testid={`server-audio-track-${trk.key}`}
                onClick={trk.onSelect}
                className={cn(
                  'min-h-[32px] rounded-lg border px-2.5 py-1 text-xs whitespace-nowrap transition-colors cursor-pointer',
                  trk.isActive
                    ? 'bg-white border-white text-black font-semibold'
                    : 'bg-[#0c0e13] border-white/[0.13] text-zinc-300 font-medium hover:text-white hover:border-white/30 hover:bg-[#141720]'
                )}
              >
                {trk.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 3. Dub Language Quick-Filter Strip (Wrapped cleanly on mobile & desktop) */}
      {audio === 'dub' && dubFilterOptions.length > 1 && (
        <div
          data-testid="dub-language-filter-strip"
          className="flex flex-wrap items-center gap-1.5"
        >
          <button
            type="button"
            data-testid="dub-filter-all"
            title={
              activeDubFilter === 'all' && !isDubSectionsCollapsed
                ? 'Click again to collapse dub lists'
                : 'Show all dub server groups'
            }
            onClick={() => {
              if (activeDubFilter === 'all') {
                setIsDubSectionsCollapsed((prev) => !prev);
              } else {
                setIsDubSectionsCollapsed(false);
                onSelectDubFilter('all');
              }
            }}
            className={cn(
              'min-h-[32px] rounded-lg border px-2.5 py-1 text-xs whitespace-nowrap transition-colors cursor-pointer inline-flex items-center gap-1',
              activeDubFilter === 'all'
                ? 'bg-white border-white text-black font-semibold'
                : 'bg-[#0c0e13] border-white/[0.13] text-zinc-400 font-medium hover:text-white hover:border-white/30'
            )}
          >
            <span>All ({dubFilterOptions.length})</span>
            {activeDubFilter === 'all' &&
              (isDubSectionsCollapsed ? (
                <ChevronDown size={12} className="shrink-0" />
              ) : (
                <ChevronUp size={12} className="shrink-0" />
              ))}
          </button>
          {dubFilterOptions.map((dubOpt) => {
            const isFilterActive = activeDubFilter === dubOpt.category;
            return (
              <button
                key={`dub-filter-${dubOpt.category}`}
                type="button"
                data-testid={`dub-filter-${dubOpt.category}`}
                onClick={() => {
                  setIsDubSectionsCollapsed(false);
                  onSelectDubFilter(dubOpt.category);
                }}
                className={cn(
                  'min-h-[32px] rounded-lg border px-2.5 py-1 text-xs whitespace-nowrap transition-colors cursor-pointer',
                  isFilterActive
                    ? 'bg-white border-white text-black font-semibold'
                    : 'bg-[#0c0e13] border-white/[0.13] text-zinc-400 font-medium hover:text-white hover:border-white/30'
                )}
              >
                {dubOpt.label}
              </button>
            );
          })}
        </div>
      )}

      {/* 4. Server Sections (Compact Multi-Row Wrapped Pills on Mobile & Desktop) */}
      {isLoadingServers && !hasServersPayload ? (
        <div className="py-3 flex items-center gap-2 text-xs text-zinc-300" data-testid="servers-loading-indicator">
          <RefreshCw size={13} className="animate-spin text-zinc-300" />
          <span>Loading servers for Episode {episode}...</span>
        </div>
      ) : audio === 'dub' && dubFilterOptions.length > 1 && isDubSectionsCollapsed ? null : (
        <div className="space-y-4">
          {sections.length === 0 && isLoadingServers ? (
            <div className="py-3 flex items-center gap-2 text-xs text-zinc-300" data-testid="servers-loading-indicator">
              <RefreshCw size={13} className="animate-spin text-zinc-300" />
              <span>Loading servers for Episode {episode}...</span>
            </div>
          ) : sections.map((section) => {
            const isEmbedSec = section.key === 'embed';
            const totalEmbeds = section.entries.length;
            const visibleEntries =
              isEmbedSec && !showAllEmbeds && totalEmbeds > 8
                ? section.entries.slice(0, 8)
                : section.entries;

            return (
              <div key={section.key} data-testid={`server-group-${section.key}`}>
                <div className="flex items-center gap-2.5 mb-2.5">
                  <span className="text-xs font-medium text-zinc-400 whitespace-nowrap">
                    {section.label}
                  </span>
                  <div className="h-px flex-1 bg-white/[0.08]" />
                </div>

                {visibleEntries.length > 0 ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {visibleEntries.map(({ srvItem, displayLabel }, srvIdx: number) => {
                        const isSelected = selectedServerId === srvItem.id;
                        const isItemBusy = switchingServerId === srvItem.id;
                        const srvDlUrl = resolveServerDownloadUrl(srvItem);
                        const isCfProtected =
                          srvItem.status === 'cloudflare_protected' ||
                          Boolean(srvItem.cloudflareProtected);
                        return (
                          <div
                            key={`${section.key}-${srvItem.id}-${srvIdx}`}
                            className={cn(
                              'inline-flex items-center rounded-lg border transition-colors max-w-full',
                              isSelected
                                ? 'bg-white border-white text-black'
                                : isItemBusy
                                ? 'bg-[#141821] border-white/35 text-white'
                                : 'bg-[#0c0e13] border-white/[0.13] hover:bg-[#141720] hover:border-white/30 text-zinc-200 hover:text-white'
                            )}
                          >
                            <button
                              type="button"
                              data-testid={`server-btn-${srvItem.id}`}
                              title={
                                isCfProtected
                                  ? 'Cloudflare-protected embed (not a direct HLS stream)'
                                  : srvItem.languageLabel
                                  ? `${displayLabel} — ${srvItem.languageLabel}`
                                  : undefined
                              }
                              onClick={() => onSelectServer(srvItem)}
                              className={cn(
                                'min-h-[36px] inline-flex items-center gap-1.5 text-xs cursor-pointer select-none active:scale-[0.98] whitespace-nowrap py-1.5',
                                srvDlUrl ? 'pl-3 pr-2.5' : 'px-3',
                                isSelected ? 'font-semibold text-black' : 'font-medium'
                              )}
                            >
                              {isItemBusy && (
                                <RefreshCw
                                  size={12}
                                  className={cn(
                                    'animate-spin shrink-0',
                                    isSelected ? 'text-black' : 'text-zinc-300'
                                  )}
                                />
                              )}
                              <span className="whitespace-nowrap">{displayLabel}</span>
                              {isCfProtected && (
                                <span
                                  className={cn(
                                    'text-[10px] font-semibold uppercase tracking-wide',
                                    isSelected ? 'text-amber-700' : 'text-amber-400'
                                  )}
                                >
                                  CF
                                </span>
                              )}
                            </button>
                            {srvDlUrl && (
                              <a
                                href={srvDlUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                download
                                data-testid={`server-download-${srvItem.id}`}
                                onClick={(e) => e.stopPropagation()}
                                title={`Download from ${displayLabel}`}
                                className={cn(
                                  'inline-flex items-center gap-1 pl-2.5 pr-3 py-1.5 text-[11px] font-medium border-l transition-colors cursor-pointer whitespace-nowrap min-h-[36px]',
                                  isSelected
                                    ? 'border-black/15 text-black/80 hover:text-black'
                                    : 'border-white/[0.1] text-zinc-400 hover:text-white'
                                )}
                              >
                                <Download size={11} className="shrink-0" />
                                <span>Download</span>
                              </a>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {isEmbedSec && totalEmbeds > 8 && (
                      <button
                        type="button"
                        data-testid="toggle-all-embeds-btn"
                        onClick={onToggleShowAllEmbeds}
                        className="mt-2 min-h-[32px] px-2.5 py-1 rounded-lg border border-white/[0.1] bg-[#0c0e13] hover:border-white/25 text-[11px] font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer inline-flex items-center gap-1"
                      >
                        {showAllEmbeds ? 'Hide extra embeds' : `Show all (${totalEmbeds}) embeds`}
                      </button>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-zinc-500 px-1">{section.emptyText}</p>
                )}
              </div>
            );
          })}

          {standaloneDownloads.length > 0 && (
            <div data-testid="server-group-downloads">
              <div className="flex items-center gap-2.5 mb-2.5">
                <span className="text-xs font-medium text-zinc-400 whitespace-nowrap">
                  Downloads
                </span>
                <div className="h-px flex-1 bg-white/[0.08]" />
              </div>
              <div className="flex flex-wrap gap-2">
                {standaloneDownloads.map((dl: any, dlIdx: number) => (
                  <a
                    key={`dl-${dlIdx}`}
                    href={getSafeDownloadUrl(dl.url) || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    download
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.13] bg-[#0c0e13] text-zinc-200 hover:bg-[#141720] hover:border-white/30 hover:text-white text-xs font-medium transition-colors whitespace-nowrap"
                  >
                    <Download size={12} className="text-zinc-400" />
                    <span>{dl.label || dl.serverName || `Download ${dlIdx + 1}`}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Non-Blocking Switching Loader & Clean Error / Fallback Banner */}
      {isBusy && (
        <div
          data-testid="server-switching-status"
          className="px-3 py-2 rounded-lg bg-[#0c0e13] border border-white/15 text-zinc-200 text-xs font-medium flex items-center gap-2"
        >
          <RefreshCw size={13} className="animate-spin shrink-0 text-zinc-300" />
          <span>Switching Episode {episode} stream & audio tracks...</span>
        </div>
      )}

      {!isBusy && (serverSwitchError || audioSwitchError) && (
        <div
          data-testid="server-switch-error-banner"
          className="px-3 py-2.5 rounded-lg bg-rose-950/30 border border-rose-500/30 text-rose-200 text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2 flex-1 min-w-[200px]">
            <ShieldAlert size={14} className="text-rose-400 shrink-0 mt-0.5" />
            <span>
              {serverSwitchError ? (
                <>
                  <strong className="text-rose-300 uppercase">{serverSwitchError.label}:</strong>{' '}
                  {serverSwitchError.error}
                </>
              ) : (
                audioSwitchError
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {serverSwitchError && (
              <button
                type="button"
                data-testid="server-error-retry-btn"
                onClick={onRetryFailedServer}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer whitespace-nowrap flex items-center gap-1.5"
              >
                <RefreshCw size={12} />
                Retry
              </button>
            )}
            {audio !== 'sub' && hasSubAvailable && onSwitchToSubFallback && (
              <button
                type="button"
                onClick={onSwitchToSubFallback}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#0c0e13] hover:bg-[#141720] border border-white/15 text-zinc-200 text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                Switch to SUB
              </button>
            )}
            <button
              type="button"
              onClick={onDismissServerError}
              className="min-h-[32px] text-xs font-medium text-rose-300 hover:text-white px-2.5 py-1 rounded-lg bg-rose-500/15 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
