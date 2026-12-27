export function hasDistinctPlayableAudioLanguages(tracks: any[]): boolean {
  const languages = new Set(
    (Array.isArray(tracks) ? tracks : [])
      .map((track) => String(track?.lang || track?.language || '').trim().toLowerCase())
      .filter((language) => language && !['und', 'unknown', 'undefined', 'n/a'].includes(language))
  );
  return languages.size >= 2;
}

export function isMultiAudioSourceEligible(source: any, tracks: any[], verifiedSwitchUrls: string[]): boolean {
  const url = String(source?.url || source?.streamUrl || source?.embedUrl || '');
  return Boolean(url && verifiedSwitchUrls.includes(url) && hasDistinctPlayableAudioLanguages(tracks));
}


export function embedInventoryCategory(server: any): 'sub' | 'dub' | 'embed' {
  const category = String(server?.category || '').trim().toLowerCase();
  if (category !== 'embed' && server?.playbackType !== 'iframe') return 'embed';
  const type = String(server?.type || '').trim().toLowerCase();
  const lang = String(server?.lang || server?.language || '').trim().toLowerCase();
  if (type === 'sub' || lang === 'japanese' || lang === 'ja' || lang === 'jpn') return 'sub';
  if (type === 'dub' && lang && !['unknown', 'undefined', 'und', 'n/a'].includes(lang)) return 'dub';
  return 'embed';
}

/** AniFlow multi/audio-track sources stay in Embed until Watch verifies switching. */

const DUB_LANGUAGES = new Set([
  'en','eng','english','english dub',
  'hi','hin','hindi','hindi dub',
  'bn','ben','bengali','bangla',
  'ko','kor','korean',
  'ta','tam','tamil',
  'te','tel','telugu',
  'ml','mal','malayalam',
  'mr','mar','marathi',
  'kn','kan','kannada',
  'pa','pan','punjabi',
  'gu','guj','gujarati',
  'es','spa','spanish','latino','castellano',
  'pt','por','portuguese','dublado',
  'fr','fre','fra','french',
  'de','ger','deu','german',
  'it','ita','italian',
  'ru','rus','russian',
  'ar','ara','arabic',
  'zh','chi','zho','chinese',
  'id','ind','indonesian',
  'th','tha','thai',
  'vi','vie','vietnamese',
  'tr','tur','turkish',
  'pl','pol','polish',
  'dub'
]);

const SUB_LANGUAGES = new Set(['ja','jp','jpn','japanese','sub']);

export function aniFlowInventoryCategory(
  source: any
): 'sub' | 'dub' | 'multiAudio' | 'embed' | 'raw' {
  if (!source || typeof source !== 'object') return 'embed';

  const explicitCategory = String(source.category || '').trim().toLowerCase();
  const audio = String(source.audio || '').trim().toLowerCase();
  const type = String(source.type || '').trim().toLowerCase();
  const verifiedLangs = Array.isArray(source.audioLanguages) ? source.audioLanguages : [];
  const tracks = Array.isArray(source.audioTracks) ? source.audioTracks : [];
  const firstTrack = tracks[0] || {};
  const language = String(
    firstTrack.lang || firstTrack.language || firstTrack.id ||
    source.language || source.lang || ''
  ).trim().toLowerCase();
  const label = String(
    source.serverName || source.name || source.server || source.id || ''
  ).trim().toLowerCase();

  if (explicitCategory === 'raw' || audio === 'raw' || type === 'raw') return 'raw';

  const verifiedLanguageCount = new Set(
    verifiedLangs
      .map((v: any) => String(v || '').trim().toLowerCase())
      .filter((v: string) => v && !['und','unknown','undefined','n/a'].includes(v))
  ).size;

  if (
    explicitCategory === 'multiaudio' ||
    (source.audioLanguagesVerified === true && verifiedLanguageCount >= 2)
  ) return 'multiAudio';

  // Keep unverified multi-track sources in Embed until Watch verifies switching.
  if (audio === 'multi' || type === 'multi' || tracks.length > 1) return 'embed';

  if (explicitCategory === 'sub' || audio === 'sub' || type === 'sub') return 'sub';
  if (
    explicitCategory.endsWith('dub') ||
    audio === 'dub' || type === 'dub'
  ) return 'dub';

  if (DUB_LANGUAGES.has(language)) return 'dub';
  if (SUB_LANGUAGES.has(language)) return 'sub';

  if (/\bdub\b/.test(label) && !/\bsub\b/.test(label)) return 'dub';
  if (/\bsub\b/.test(label) && !/\bdub\b/.test(label)) return 'sub';

  return 'embed';
}

export function aniFlowAudioIdentity(source: any): { category: string; lang: string } {
  const sourceCategory = aniFlowInventoryCategory(source);
  const tracks = Array.isArray(source?.audioTracks) ? source.audioTracks : [];
  const firstTrack = tracks[0] || {};
  const language = String(
    firstTrack?.lang || firstTrack?.language || firstTrack?.id || source?.language || ''
  ).trim().toLowerCase();

  if (sourceCategory === 'sub') return { category: 'sub', lang: 'japanese' };
  if (sourceCategory === 'raw') return { category: 'raw', lang: 'raw' };
  if (sourceCategory === 'multiAudio') return { category: 'multiAudio', lang: 'multi' };

  const dubCategoryByLanguage: Record<string, [string, string]> = {
    en: ['englishDub', 'english'], english: ['englishDub', 'english'], eng: ['englishDub', 'english'],
    hi: ['hindiDub', 'hindi'], hindi: ['hindiDub', 'hindi'], hin: ['hindiDub', 'hindi'],
    bn: ['bengaliDub', 'bengali'], bengali: ['bengaliDub', 'bengali'], ben: ['bengaliDub', 'bengali'],
    ko: ['koreanDub', 'korean'], korean: ['koreanDub', 'korean'], kor: ['koreanDub', 'korean'],
    ta: ['tamilDub', 'tamil'], tamil: ['tamilDub', 'tamil'], tam: ['tamilDub', 'tamil'],
    te: ['teluguDub', 'telugu'], telugu: ['teluguDub', 'telugu'], tel: ['teluguDub', 'telugu'],
    ml: ['malayalamDub', 'malayalam'], malayalam: ['malayalamDub', 'malayalam'], mal: ['malayalamDub', 'malayalam'],
  };

  if (sourceCategory === 'dub' && dubCategoryByLanguage[language]) {
    const [category, lang] = dubCategoryByLanguage[language];
    return { category, lang };
  }

  return { category: 'embed', lang: language || 'unknown' };
}

/** AniFlow omits season on some records; only infer the default season. */
export function aniFlowSeasonMatches(
  requestedSeason: unknown,
  sourceSeason: unknown,
  opts: { canonicalIdMatched?: boolean } = {}
): boolean {
  const hasRequested = requestedSeason !== undefined && requestedSeason !== null && String(requestedSeason).trim() !== '';
  const hasSource = sourceSeason !== undefined && sourceSeason !== null && String(sourceSeason).trim() !== '';
  const requested = hasRequested ? Number(requestedSeason) : NaN;
  const returned = hasSource ? Number(sourceSeason) : NaN;

  if (!Number.isFinite(requested) || requested < 0) return true;
  if (requested === 0) return !Number.isFinite(returned) || returned === 0;
  if (Number.isFinite(returned) && returned === 0) return false;
  if (Number.isFinite(returned) && returned > 0) return Math.trunc(returned) === Math.trunc(requested);
  if (Math.trunc(requested) === 1) return true;
  return Boolean(opts.canonicalIdMatched);
}
