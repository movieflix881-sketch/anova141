export interface ManualSelectionSwitchOpts {
  isAutoFallback?: boolean;
}

export function nextManualSelectionState(
  currentIsManual: boolean,
  switchOpts?: ManualSelectionSwitchOpts
): boolean {
  if (switchOpts?.isAutoFallback) {
    return currentIsManual;
  }
  return true;
}

export function shouldTriggerAutoFailover(opts: {
  autoServerSwitch: boolean;
  isManualSelection: boolean;
}): boolean {
  return Boolean(opts.autoServerSwitch && !opts.isManualSelection);
}

export function resolvePlaybackErrorAction(opts: {
  autoServerSwitch: boolean;
  isManualSelection: boolean;
  reason: string;
  code: string;
}):
  | { action: 'failover'; reason: string }
  | { action: 'show_error'; reason: string; code: string } {
  if (shouldTriggerAutoFailover({ autoServerSwitch: opts.autoServerSwitch, isManualSelection: opts.isManualSelection })) {
    return { action: 'failover', reason: opts.reason };
  }
  if (opts.isManualSelection) {
    return {
      action: 'show_error',
      reason: `Selected server failed (${opts.reason}). Switch to another server.`,
      code: opts.code,
    };
  }
  return {
    action: 'show_error',
    reason: opts.reason,
    code: opts.code,
  };
}

export function shouldAllowDirectEmbedFallback(input: {
  resolverResponse: any;
  candidate: any;
  expected: {
    title?: string;
    anilistId?: number;
    malId?: number;
    format?: string;
    episode: number;
    serversEpisode?: number;
    hasCanonicalMapping?: boolean;
  };
  safeEmbedUrl: string | null;
  doesPayloadMatchLockedAnime: (payload: any) => boolean;
}): { allowed: boolean; reason?: string } {
  const { resolverResponse, candidate, expected, safeEmbedUrl, doesPayloadMatchLockedAnime } = input;
  if (!safeEmbedUrl) {
    return { allowed: false, reason: 'No safe embed URL available.' };
  }
  if (!resolverResponse?.success || !resolverResponse?.data) {
    return { allowed: false, reason: resolverResponse?.error || 'Upstream resolver failed verification.' };
  }
  const d = resolverResponse.data;

  if (expected.serversEpisode !== undefined && Number(expected.serversEpisode) !== Number(expected.episode)) {
    return { allowed: false, reason: 'Server list episode mismatch.' };
  }
  if (d.episode !== undefined && d.episode !== null && Number(d.episode) !== Number(expected.episode)) {
    return { allowed: false, reason: `Resolved episode ${d.episode} does not match Episode ${expected.episode}.` };
  }

  const candProvRoot = String(candidate?.provider || '').trim().toLowerCase().split(':')[0];
  const respProvRoot = String(d?.provider || '').trim().toLowerCase().split(':')[0];
  if (candProvRoot && respProvRoot && candProvRoot !== respProvRoot) {
    return { allowed: false, reason: `Provider mismatch (${respProvRoot} !== ${candProvRoot}).` };
  }

  const alConflict =
    expected.anilistId && d.anilistId && Number(d.anilistId) !== Number(expected.anilistId);
  const malConflict =
    expected.malId && d.malId && Number(d.malId) !== Number(expected.malId);
  if (alConflict || malConflict) {
    return { allowed: false, reason: 'Anime ID mismatch on resolved payload.' };
  }

  const hasExactIdConfirm = Boolean(
    expected.hasCanonicalMapping &&
      ((expected.anilistId && Number(d.anilistId) === Number(expected.anilistId)) ||
        (expected.malId && Number(d.malId) === Number(expected.malId)))
  );

  if (!hasExactIdConfirm && !doesPayloadMatchLockedAnime(d)) {
    return { allowed: false, reason: 'Resolved payload failed anime identity check.' };
  }

  return { allowed: true };
}

export function shouldHoldPlaybackErrorState(input: {
  isAnimeInfoSettled: boolean;
  isCheckingServers: boolean;
  isResolvingSdkStream: boolean;
  isLoadingDbEpisode: boolean;
  isAniVaultSwitching: boolean | string | null;
  switchingProviderId: boolean | string | null;
  aniVaultServersLoading: boolean;
  hasAvailableFallbackServers?: boolean;
  isManualSelection?: boolean;
  hasExplicitPlayerError?: boolean;
  hasExplicitServerSwitchError?: boolean;
  hasExplicitAudioSwitchError?: boolean;
}): boolean {
  if (
    !input.isAnimeInfoSettled ||
    input.isCheckingServers ||
    input.isResolvingSdkStream ||
    input.isLoadingDbEpisode ||
    Boolean(input.isAniVaultSwitching) ||
    Boolean(input.switchingProviderId) ||
    input.aniVaultServersLoading
  ) {
    return true;
  }

  // While auto-selection/failover still has candidate servers to try and no terminal error has been finalized, hold loader
  if (
    !input.isManualSelection &&
    !input.hasExplicitPlayerError &&
    !input.hasExplicitServerSwitchError &&
    !input.hasExplicitAudioSwitchError &&
    input.hasAvailableFallbackServers
  ) {
    return true;
  }

  return false;
}

