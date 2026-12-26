export type AniFlowInventoryCategory = 'sub' | 'dub' | 'multiAudio' | 'raw' | 'embed';

const DUB_LANGUAGES = new Set([
  'en',
  'eng',
  'english',
  'english dub',
  'hi',
  'hin',
  'hindi',
  'hindi dub',
  'bn',
  'ben',
  'bengali',
  'bangla',
  'ko',
  'kor',
  'korean',
  'ta',
  'tam',
  'tamil',
  'te',
  'tel',
  'telugu',
  'ml',
  'mal',
  'malayalam',
  'mr',
  'mar',
  'marathi',
  'kn',
  'kan',
  'kannada',
  'pa',
  'pan',
  'punjabi',
  'gu',
  'guj',
  'gujarati',
  'es',
  'spa',
  'spanish',
  'latino',
  'castellano',
  'pt',
  'por',
  'portuguese',
  'dublado',
  'fr',
  'fre',
  'fra',
  'french',
  'de',
  'ger',
  'deu',
  'german',
  'it',
  'ita',
  'italian',
  'ru',
  'rus',
  'russian',
  'ar',
  'ara',
  'arabic',
  'zh',
  'chi',
  'zho',
  'chinese',
  'id',
  'ind',
  'indonesian',
  'th',
  'tha',
  'thai',
  'vi',
  'vie',
  'vietnamese',
  'tr',
  'tur',
  'turkish',
  'pl',
  'pol',
  'polish',
  'dub',
]);

const SUB_LANGUAGES = new Set(['ja', 'jp', 'jpn', 'japanese', 'sub']);

export function aniFlowSeasonMatches(
  requestedSeason: unknown,
  sourceSeason: unknown,
  opts: { canonicalIdMatched?: boolean } = {}
): boolean {
  const hasReq = requestedSeason !== undefined && requestedSeason !== null && String(requestedSeason).trim() !== '';
  const hasSrc = sourceSeason !== undefined && sourceSeason !== null && String(sourceSeason).trim() !== '';
  const req = hasReq ? Number(requestedSeason) : NaN;
  const src = hasSrc ? Number(sourceSeason) : NaN;

  if (!Number.isFinite(req) || req < 0) return true;

  // Never treat Season 0 and Season 1+ as interchangeable
  if (req === 0) {
    return !Number.isFinite(src) || src === 0;
  }
  if (hasSrc && Number.isFinite(src) && src === 0 && req >= 1) {
    return false;
  }

  if (Number.isFinite(src) && src > 0) {
    return Math.trunc(src) === Math.trunc(req);
  }

  if (Math.trunc(req) === 1) return true;
  return Boolean(opts.canonicalIdMatched);
}

export function aniFlowInventoryCategory(source: any): AniFlowInventoryCategory {
  if (!source || typeof source !== 'object') return 'embed';

  const explicitCategory = String(source.category || '').trim().toLowerCase();
  const explicitAudio = String(source.audio || '').trim().toLowerCase();
  const explicitType = String(source.type || '').trim().toLowerCase();
  const verifiedLangs = Array.isArray(source.audioLanguages) ? source.audioLanguages : [];
  const tracks = Array.isArray(source.audioTracks) ? source.audioTracks : [];
  const firstTrack = tracks[0] || {};
  const trackLang = String(
    firstTrack?.lang || firstTrack?.language || firstTrack?.id || source.language || ''
  )
    .trim()
    .toLowerCase();
  const label = String(source.serverName || source.name || source.server || source.id || '')
    .trim()
    .toLowerCase();

  // A multi-track result stays in Embed until the Watch player verifies real audio switching.
  if (explicitAudio === 'multi' || explicitType === 'multi' || tracks.length > 1) {
    return 'embed';
  }

  if (explicitCategory === 'raw' || explicitAudio === 'raw' || explicitType === 'raw') {
    return 'raw';
  }

  if (
    explicitCategory === 'multiaudio' ||
    (source.audioLanguagesVerified === true && verifiedLangs.length >= 2)
  ) {
    return 'multiAudio';
  }

  if (explicitCategory === 'sub') {
    return 'sub';
  }

  if (
    explicitCategory.endsWith('dub') ||
    explicitAudio === 'dub' ||
    explicitType === 'dub'
  ) {
    return 'dub';
  }

  if (explicitAudio === 'sub' || explicitType === 'sub') {
    return 'sub';
  }

  if (trackLang && DUB_LANGUAGES.has(trackLang)) {
    return 'dub';
  }

  if (trackLang && SUB_LANGUAGES.has(trackLang)) {
    return 'sub';
  }

  if (/\bdub\b/.test(label) && !/\bsub\b/.test(label)) {
    return 'dub';
  }

  if (/\bsub\b/.test(label) && !/\bdub\b/.test(label)) {
    return 'sub';
  }

  return 'embed';
}

/** Keep generic AniFlow dub sources unclassified until the source reports a real audio language. */
export function aniFlowAudioIdentity(source: any): { category: string; lang: string } {
  const sourceCategory = aniFlowInventoryCategory(source);
  const tracks = Array.isArray(source?.audioTracks) ? source.audioTracks : [];
  const firstTrack = tracks[0] || {};
  const language = String(
    firstTrack?.lang || firstTrack?.language || firstTrack?.id || source?.language || ''
  ).trim().toLowerCase();

  if (sourceCategory === 'sub') return { category: 'sub', lang: 'japanese' };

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
