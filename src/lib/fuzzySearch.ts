import Fuse from 'fuse.js';

export interface SearchableAnime {
  id: string;
  title: string;
  poster?: string;
  banner?: string;
  type?: string;
  status?: string;
  season?: string;
  year?: string | number;
  season_year?: string | number;
  genres?: string[];
  rating?: string | number;
  description?: string;
  englishTitle?: string;
  romajiTitle?: string;
  synonyms?: string[];
  aliases?: string[];
  [key: string]: any;
}

// Dictionary of known aliases, typos, romaji, and short titles
const KNOWN_ALIASES_MAP: Record<string, string[]> = {
  "jujutsu kaisen": [
    "jujutsu", "kaisen", "jujutsu keisan", "jjk", "jujutsukaisen", "sorcery fight"
  ],
  "solo leveling": [
    "solo", "leveling", "leviling", "solo leveling", "solo levelling", 
    "sololeveling", "ore dake level up na ken"
  ],
  "rent-a-girlfriend": [
    "rent girlfriend", "rent-a-girlfriend", "rent girlfriend anime", 
    "kanojo okarishimasu", "rent a girlfriend", "rentgirlfriend"
  ],
  "attack on titan": [
    "attack titan", "aot", "attack on titan", "shingeki no kyojin", 
    "shingeki", "attackontitan"
  ],
  "demon slayer": [
    "demom slayer", "demon slayer", "kimetsu no yaiba", "kimetsu", 
    "demon slayer kimetsu no yaiba", "demonslayer"
  ],
  "my hero academia": [
    "mha", "bnha", "boku no hero", "my hero academia", 
    "boku no hero academia", "myheroacademia"
  ],
  "one piece": ["op", "one piece", "onepiece"],
  "naruto": ["naruto", "naruto shippuden", "narutogame"],
  "bleach": ["bleach", "bleach thousand year blood war", "tybw"],
  "death note": ["death note", "deathnote"],
  "tokyo ghoul": ["tokyo ghoul", "tokyoghoul"],
  "fullmetal alchemist": ["fma", "fmab", "fullmetal alchemist brotherhood"],
  "chainsaw man": ["csm", "chainsaw man", "chainsawman"],
  "spy x family": ["spy family", "spy x family", "spyxfamily"],
  "hunter x hunter": ["hxh", "hunter x hunter", "hunter hunter"],
  "sword art online": ["sao", "sword art online"],
  "tokyo revengers": ["tokyo revengers", "tokyorevengers"],
  "haikyu!!": ["haikyu", "haikyuu", "haikyu!!"],
  "kaguya-sama": ["kaguya sama", "kaguya", "kaguya sama wa kokorasetai"],
  "oshi no ko": ["oshi no ko", "osino ko", "oshinoko"],
  "mushoku tensei": ["jobless reincarnation", "mushoku tensei"],
  "dragon ball": ["dbz", "dragon ball", "dragonball", "dragon ball z", "dragon ball super"],
  "re:zero": ["rezero", "re:zero", "re zero", "starting life in another world"],
  "fate/zero": ["fate zero", "fate stay night", "fate"],
  "jojo's bizarre adventure": ["jojo", "jojos bizarre adventure", "jjba"],
  "classroom of the elite": ["cote", "classroom of the elite", "youkoso jitsuryoku"],
  "vinland saga": ["vinland saga", "vinlandsaga"],
  "steins;gate": ["steins gate", "steinsgate", "steins;gate"],
  "horimiya": ["horimiya"],
  "blue lock": ["blue lock", "bluelock"],
  "bocchi the rock!": ["bocchi", "bocchi the rock"],
  "frieren": ["frieren", "frieren beyond journey's end", "sousou no frieren"],
  "kaiju no. 8": ["kaiju no 8", "kaiju 8", "kaijuno8"],
  "dandadan": ["dandadan"],
  "hell's paradise": ["jigokuraku", "hells paradise", "hell's paradise"],
  "wind breaker": ["wind breaker", "windbreaker"],
  "mashle": ["mashle", "mashle magic and muscles"]
};

/**
 * Returns a corrected canonical search query if the rawQuery matches a known typo/alias or has high similarity
 */
export function suggestCorrectedKeyword(rawQuery: string): string {
  if (!rawQuery) return '';
  const norm = normalizeString(rawQuery);
  const cleanSpaced = cleanSpacedString(rawQuery);

  if (!norm) return '';

  for (const [canonicalTitle, aliasList] of Object.entries(KNOWN_ALIASES_MAP)) {
    const canonicalNorm = normalizeString(canonicalTitle);
    if (norm === canonicalNorm) return canonicalTitle;
    for (const a of aliasList) {
      if (norm === normalizeString(a) || cleanSpaced === cleanSpacedString(a)) {
        return canonicalTitle;
      }
    }
  }

  // Fuzzy similarity lookup against dictionary
  for (const [canonicalTitle, aliasList] of Object.entries(KNOWN_ALIASES_MAP)) {
    const canonicalNorm = normalizeString(canonicalTitle);
    if (calculateSimilarity(norm, canonicalNorm) >= 0.70) {
      return canonicalTitle;
    }
    for (const a of aliasList) {
      if (a.length >= 3 && calculateSimilarity(norm, normalizeString(a)) >= 0.70) {
        return canonicalTitle;
      }
    }
  }

  return rawQuery;
}

/**
 * Normalizes any string by stripping uppercase/lowercase, extra spaces, symbols, hyphens, apostrophes, colons.
 * E.g., "Jujutsu-Kaisen: Season 1" -> "jujutsukaisen season 1" or "jujutsukaisen"
 */
export function normalizeString(str: string): string {
  if (!str) return '';
  return str
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
}

/**
 * Clean string preserving spaces between words for token matching
 */
export function cleanSpacedString(str: string): string {
  if (!str) return '';
  return str
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Auto-generates acronyms and token variations for titles
 */
export function generateAutoAliases(title: string): string[] {
  if (!title) return [];
  const aliases: Set<string> = new Set();
  
  const cleanSpaced = cleanSpacedString(title);
  const normalized = normalizeString(title);
  aliases.add(cleanSpaced);
  aliases.add(normalized);

  // Generate acronym (e.g. "Attack on Titan" -> "aot", "Jujutsu Kaisen" -> "jjk" or "jk")
  const words = cleanSpaced.split(' ').filter(w => w.length > 0);
  if (words.length >= 2) {
    const acronym = words.map(w => w[0]).join('');
    if (acronym.length >= 2) {
      aliases.add(acronym);
    }
    // Filter common stop words for secondary acronym
    const stopWords = new Set(['of', 'the', 'a', 'an', 'on', 'in', 'no', 'wa', 'to', 'for', 'and', 'or', 'is', 'x']);
    const meaningfulWords = words.filter(w => !stopWords.has(w));
    if (meaningfulWords.length >= 2 && meaningfulWords.length !== words.length) {
      const meaningfulAcronym = meaningfulWords.map(w => w[0]).join('');
      if (meaningfulAcronym.length >= 2) {
        aliases.add(meaningfulAcronym);
      }
    }
  }

  // Check known aliases dictionary
  const normalizedKey = cleanSpaced;
  for (const [key, knownList] of Object.entries(KNOWN_ALIASES_MAP)) {
    if (normalizedKey.includes(key) || key.includes(normalizedKey) || normalized.includes(normalizeString(key))) {
      knownList.forEach(a => {
        aliases.add(a);
        aliases.add(cleanSpacedString(a));
        aliases.add(normalizeString(a));
      });
    }
  }

  return Array.from(aliases).filter(Boolean);
}

/**
 * Calculates Levenshtein similarity ratio between 0.0 and 1.0
 */
export function calculateSimilarity(s1: string, s2: string): number {
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1.0;
  
  const len1 = s1.length;
  const len2 = s2.length;
  if (len1 === 0) return len2 === 0 ? 1.0 : 0.0;
  if (len2 === 0) return 0.0;

  const track = Array(len2 + 1).fill(null).map(() => Array(len1 + 1).fill(0));

  for (let i = 0; i <= len1; i += 1) track[0][i] = i;
  for (let j = 0; j <= len2; j += 1) track[j][0] = j;

  for (let j = 1; j <= len2; j += 1) {
    for (let i = 1; i <= len1; i += 1) {
      const indicator = s1[i - 1] === s2[j - 1] ? 0 : 1;
      track[j][i] = Math.min(
        track[j][i - 1] + 1, // deletion
        track[j - 1][i] + 1, // insertion
        track[j - 1][i - 1] + indicator // substitution
      );
    }
  }

  const distance = track[len2][len1];
  const maxLen = Math.max(len1, len2);
  return 1.0 - distance / maxLen;
}

interface IndexedItem {
  anime: SearchableAnime;
  titleNorm: string;
  titleCleanSpaced: string;
  allAliases: string[];
  allAliasesNorm: string[];
  genresClean: string[];
}

let cachedAnimeListRef: SearchableAnime[] | null = null;
let cachedIndexedItems: IndexedItem[] = [];
let cachedFuseInstance: Fuse<IndexedItem> | null = null;

/**
 * Builds or retrieves the cached in-memory search index
 */
export function buildSearchIndex(animeList: SearchableAnime[]) {
  if (cachedAnimeListRef === animeList && cachedFuseInstance && cachedIndexedItems.length > 0) {
    return { indexedItems: cachedIndexedItems, fuse: cachedFuseInstance };
  }

  cachedAnimeListRef = animeList;
  cachedIndexedItems = animeList.map(anime => {
    const mainTitle = anime.title || '';
    const engTitle = anime.englishTitle || (anime as any).english_title || (anime as any).title_english || (anime as any).titles?.english || (anime as any).english || '';
    const romTitle = anime.romajiTitle || (anime as any).romaji_title || (anime as any).title_romaji || (anime as any).titles?.romaji || (anime as any).romaji || '';
    const nativeTitle = anime.japaneseTitle || anime.nativeTitle || (anime as any).native_title || (anime as any).title_japanese || (anime as any).titles?.native || (anime as any).japanese || '';
    
    const altList = Array.isArray(anime.synonyms) 
      ? anime.synonyms 
      : (Array.isArray((anime as any).altTitles) 
          ? (anime as any).altTitles 
          : (Array.isArray((anime as any).alternative_titles) ? (anime as any).alternative_titles : []));
    
    const customAliases = Array.isArray(anime.aliases) ? anime.aliases : [];
    const keywordsList = Array.isArray((anime as any).keywords) 
      ? (anime as any).keywords 
      : (typeof (anime as any).keywords === 'string' ? (anime as any).keywords.split(',') : []);
    const tagsList = Array.isArray((anime as any).tags) ? (anime as any).tags : [];

    const combinedTitles = [mainTitle, engTitle, romTitle, nativeTitle, ...altList, ...keywordsList, ...tagsList].filter(Boolean).map(s => String(s).trim());
    const autoAliases = combinedTitles.flatMap(t => generateAutoAliases(t));

    const allAliases = Array.from(new Set([...combinedTitles, ...autoAliases, ...customAliases]));
    const allAliasesNorm = allAliases.map(a => normalizeString(a));
    const genresClean = Array.isArray(anime.genres)
      ? anime.genres.map(g => cleanSpacedString(typeof g === 'string' ? g : (g as any)?.name || ''))
      : [];

    return {
      anime,
      titleNorm: normalizeString(mainTitle),
      titleCleanSpaced: cleanSpacedString(mainTitle),
      allAliases,
      allAliasesNorm,
      genresClean
    };
  });

  cachedFuseInstance = new Fuse(cachedIndexedItems, {
    keys: [
      { name: 'titleCleanSpaced', weight: 0.65 },
      { name: 'allAliases', weight: 0.35 }
    ],
    threshold: 0.26, // Tight sensitivity: prevents unrelated matches like "Violet Evergarden" for "demon"
    distance: 60,
    minMatchCharLength: 3,
    includeScore: true,
    ignoreLocation: true,
    useExtendedSearch: false
  });

  return { indexedItems: cachedIndexedItems, fuse: cachedFuseInstance };
}

export function isMovieItem(item: SearchableAnime): boolean {
  if (!item) return false;
  const aType = (item.type || (item as any).format || '').toLowerCase().trim();
  const idStr = String(item.id || '').toLowerCase();
  const playlistStr = String((item as any).playlistId || '').toLowerCase();

  // Explicit ID or property markers
  if (idStr.startsWith('yt-movie') || idStr.startsWith('movie-yt') || playlistStr.startsWith('yt-movie')) return true;
  if ((item as any).isMovie === true) return true;
  if ((item as any).categories && ((item as any).categories.movie === true || (item as any).categories.movies === true)) return true;
  if (aType === 'movie' || aType === 'film' || aType.includes('movie') || aType.includes('film')) return true;

  const title = (item.title || (item as any).name || '').toLowerCase();
  if (
    title.includes('movie') || 
    title.includes(' film') || 
    title.includes('the movie') || 
    title.includes('cinema') ||
    title.includes('gekijouban') ||
    title.includes('gekijoban')
  ) return true;

  // Check genres array for explicit movie tags
  const genres = Array.isArray(item.genres) 
    ? item.genres.map(g => (typeof g === 'string' ? g : (g as any)?.name || '').toLowerCase()) 
    : [];
  if (genres.some(g => g.includes('movie') || g.includes('film'))) {
    return true;
  }

  // Single episode non-TV specials/OVAs/ONAs without high episode count
  if (Number(item.episodes) === 1 && aType !== 'tv' && aType !== 'ongoing') {
    return true;
  }

  return false;
}

function hasValidPosterForRanking(item: any): boolean {
  const p = String(item?.poster || (Array.isArray(item?.posterCandidates) ? item.posterCandidates[0] : '') || '').trim();
  return Boolean(p && !p.startsWith('data:image/svg') && !p.includes('/default.'));
}

function escapeRegexForFuzzy(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Ultra-fast synchronous filter for instant search bar dropdown matching
 * against already-loaded live items (strict title/alias matching only).
 */
export function quickFilterLocalAnime<T extends SearchableAnime>(
  query: string,
  animeList: T[],
  limit = 10
): T[] {
  const rawQuery = (query || '').trim();
  const spacedQuery = cleanSpacedString(rawQuery);
  const normQuery = normalizeString(rawQuery);
  if (!spacedQuery || !normQuery || normQuery.length < 2 || !Array.isArray(animeList) || animeList.length === 0) {
    return [];
  }

  const wordStartRe = new RegExp(`(?:^|\\s)${escapeRegexForFuzzy(spacedQuery)}`, 'i');
  const ranked: Array<{ item: T; score: number }> = [];
  const seen = new Set<string>();

  for (const anime of animeList) {
    if (!anime || !anime.id || !anime.title) continue;
    const idKey = String(anime.id).trim().toLowerCase();
    if (seen.has(idKey)) continue;

    const candidates = [
      anime.englishTitle || (anime as any).titleEnglish,
      anime.title,
      anime.romajiTitle,
      anime.japaneseTitle,
      ...(Array.isArray((anime as any).alternateTitles) ? (anime as any).alternateTitles : []),
      ...(Array.isArray(anime.synonyms) ? anime.synonyms : []),
    ].filter((t): t is string => typeof t === 'string' && t.trim().length > 0);

    let bestScore = 0;
    for (let i = 0; i < candidates.length; i++) {
      const tSpaced = cleanSpacedString(candidates[i]);
      const tNorm = normalizeString(candidates[i]);
      if (!tSpaced || !tNorm) continue;
      const primaryBoost = i <= 1 ? 20 : 0;

      if (tSpaced === spacedQuery || tNorm === normQuery) {
        bestScore = Math.max(bestScore, 1000 + primaryBoost);
      } else if (tSpaced.startsWith(`${spacedQuery} `)) {
        bestScore = Math.max(bestScore, 920 + primaryBoost);
      } else if (tSpaced.startsWith(spacedQuery) || (normQuery.length >= 3 && tNorm.startsWith(normQuery))) {
        bestScore = Math.max(bestScore, 840 + primaryBoost);
      } else if (wordStartRe.test(tSpaced)) {
        bestScore = Math.max(bestScore, 740 + primaryBoost);
      } else if (normQuery.length >= 3 && (tSpaced.includes(spacedQuery) || tNorm.includes(normQuery))) {
        bestScore = Math.max(bestScore, 620 + primaryBoost);
      }
    }

    if (bestScore > 0) {
      seen.add(idKey);
      const posterBoost = hasValidPosterForRanking(anime) ? 55 : 0;
      const dubBoost = (anime as any).dubAvailable ? 15 : 0;
      const ratingNum = parseFloat(String(anime.rating || '0')) || 0;
      ranked.push({ item: anime, score: bestScore + posterBoost + dubBoost + Math.min(20, ratingNum * 2) });
    }
  }

  return ranked
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.item);
}

/**
 * Primary Smart Fuzzy Search Function
 * Ranks strictly by:
 * 1. Exact title / Exact normalized title
 * 2. Word-start & prefix match on title / English title
 * 3. Substring match on title / aliases
 * 4. Known alias / acronym exact match
 * 5. Tight typo match (Similarity score >= 0.78 on queries >= 4 chars)
 * 6. Valid poster + Popularity / Score
 */
export function fuzzySearchAnime(
  query: string, 
  animeList: SearchableAnime[], 
  options: {
    type?: string;
    status?: string;
    season?: string;
    year?: string | number;
    genre?: string;
  } = {}
): SearchableAnime[] {
  if (!animeList || animeList.length === 0) return [];
  
  const rawQuery = (query || '').trim();
  const normQuery = normalizeString(rawQuery);
  const spacedQuery = cleanSpacedString(rawQuery);

  const MOVIE_TERMS = ['movie', 'movies', 'anime movies', 'anime movie', 'film', 'films'];
  const TV_TERMS = ['tv', 'series', 'tv series', 'shows', 'anime series', 'anime shows'];

  const optType = (options.type || '').toLowerCase().trim();
  const optGenre = (options.genre || '').toLowerCase().trim();

  const isMovieFilter = (
    MOVIE_TERMS.includes(optType) ||
    MOVIE_TERMS.includes(optGenre) ||
    MOVIE_TERMS.includes(normQuery)
  );

  const isTvFilter = (
    TV_TERMS.includes(optType) ||
    TV_TERMS.includes(optGenre) ||
    TV_TERMS.includes(normQuery)
  );

  // Filters helper
  const passesFilters = (item: SearchableAnime): boolean => {
    // 1. Strict Movie vs TV separation
    if (isMovieFilter) {
      if (!isMovieItem(item)) return false;
    } else if (isTvFilter) {
      if (isMovieItem(item)) return false;
    } else if (optType && optType !== 'all') {
      const aType = (item.type || '').toLowerCase();
      if (!aType.includes(optType)) return false;
    }

    if (options.status && options.status.toLowerCase() !== 'all') {
      const aStatus = (item.status || '').toLowerCase();
      const fStatus = options.status.toLowerCase();
      if ((fStatus === 'completed' || fStatus === 'finished') && !aStatus.includes('completed') && !aStatus.includes('finished')) return false;
      if ((fStatus === 'releasing' || fStatus === 'ongoing') && !aStatus.includes('releasing') && !aStatus.includes('ongoing') && !aStatus.includes('airing')) return false;
    }

    if (options.year && String(options.year).toLowerCase() !== 'all') {
      const aYear = String(item.season_year || item.year || '');
      if (!aYear.includes(String(options.year))) return false;
    }

    if (options.season && options.season.toLowerCase() !== 'all') {
      const aSeason = String(item.season || '').toLowerCase();
      if (!aSeason.includes(options.season.toLowerCase())) return false;
    }

    if (options.genre && options.genre.toLowerCase() !== 'all') {
      const gClean = options.genre.toLowerCase().trim();
      const normGClean = gClean.replace(/[^a-z0-9]/g, '');

      if (!MOVIE_TERMS.includes(gClean) && !TV_TERMS.includes(gClean) && gClean !== 'anime') {
        let matched = false;

        // 1. Check item.categories object
        if (item.categories && typeof item.categories === 'object') {
          for (const [key, value] of Object.entries(item.categories)) {
            if (value === true) {
              const lowerKey = key.toLowerCase().trim();
              const normKey = lowerKey.replace(/[^a-z0-9]/g, '');
              if (lowerKey === gClean || normKey === normGClean) {
                matched = true;
                break;
              }
            }
          }
        }

        // 2. Check item.genres (exact or normalized match)
        if (!matched && item.genres) {
          let genreList: string[] = [];
          if (Array.isArray(item.genres)) {
            genreList = item.genres.map(g => (typeof g === 'string' ? g : (g as any)?.name || '').toLowerCase().trim());
          } else if (typeof item.genres === 'string') {
            genreList = (item.genres as string).split(/[,\/|;]+/).map(s => s.trim().toLowerCase());
          }
          if (genreList.some(g => {
            if (!g) return false;
            const normG = g.replace(/[^a-z0-9]/g, '');
            if (!normG) return false;
            return normG === normGClean || g === gClean || (normG.length >= 3 && normGClean.length >= 3 && (normG.includes(normGClean) || normGClean.includes(normG)));
          })) {
            matched = true;
          }
        }

        // 3. Language & Special Category checks
        if (!matched) {
          if (normGClean === 'cartoon' || normGClean === 'cartoons') {
            const titleLow = String(item.title || '').toLowerCase();
            const idLow = String(item.id || '').toLowerCase();
            const cartoonKeywords = [
              'ben 10', 'transformers', 'loud house', 'doraemon', 'shin-chan', 'avatar',
              'teen titans', 'rick and morty', 'gravity falls', 'adventure time',
              'tom and jerry', 'spider-man', 'batman', 'oggy'
            ];
            const isCartoon = (item as any).isCartoon === true || 
              String((item as any).type || '').toLowerCase() === 'cartoon' ||
              cartoonKeywords.some(k => titleLow.includes(k) || idLow.includes(k));
            if (isCartoon) matched = true;
          } else if (normGClean === 'hindidubbed' || normGClean === 'hindi' || normGClean === 'hindidub') {
            if (item.hindiAvailable === true || String(item.language || '').toLowerCase().includes('hindi') || (item as any).dubAvailable === true) {
              matched = true;
            }
          } else if (normGClean === 'bangladubbed' || normGClean === 'bangla' || normGClean === 'bangladub') {
            if (String(item.language || '').toLowerCase().includes('bangla') || String(item.title || '').toLowerCase().includes('bangla')) {
              matched = true;
            }
          } else if (normGClean === 'englishdubbed' || normGClean === 'english' || normGClean === 'englishdub') {
            if (String(item.language || '').toLowerCase().includes('english') || String(item.title || '').toLowerCase().includes('eng')) {
              matched = true;
            }
          } else if (normGClean === 'toprated') {
            const score = parseFloat(String((item as any).score || (item as any).rating || '0')) || 0;
            if (score >= 8.0) matched = true;
          } else if (normGClean === 'trending' || normGClean === 'popular') {
            const isTrendingOrPopular = Boolean(
              item.categories?.trending || 
              item.categories?.popular || 
              (parseFloat(String((item as any).score || (item as any).rating || '0')) || 0) >= 8.0
            );
            if (isTrendingOrPopular) matched = true;
          } else if (normGClean === 'ongoing' || normGClean === 'releasing') {
            const status = String(item.status || '').toLowerCase();
            if (status.includes('releasing') || status.includes('ongoing') || status.includes('airing')) matched = true;
          } else if (normGClean === 'completed' || normGClean === 'finished') {
            const status = String(item.status || '').toLowerCase();
            if (status.includes('completed') || status.includes('finished')) matched = true;
          }
        }

        if (!matched) return false;
      }
    }

    return true;
  };

  // If query is empty or 'all' or category browsing, return all filtered items ordered by popularity/rating
  const isCategoryBrowsing = Boolean(
    optGenre && (!normQuery || normQuery === optGenre || normalizeString(optGenre) === normQuery)
  );

  const isAllQuery = !normQuery || isCategoryBrowsing || [
    'all',
    'allanime',
    'all anime',
    'all-anime',
    'all_anime',
    'all animes',
    'allanimes',
    'browse',
    'everything',
    ...MOVIE_TERMS,
    ...TV_TERMS,
    'anime'
  ].includes(normQuery);

  if (isAllQuery) {
    const filtered = animeList.filter(passesFilters);
    return filtered.sort((a, b) => {
      const scoreA = parseFloat(String((a as any).score || (a as any).rating || '0')) || 0;
      const scoreB = parseFloat(String((b as any).score || (b as any).rating || '0')) || 0;
      return scoreB - scoreA;
    });
  }

  const { indexedItems, fuse } = buildSearchIndex(animeList);

  const exactMatches: { item: IndexedItem; score: number }[] = [];
  const prefixMatches: { item: IndexedItem; score: number }[] = [];
  const substringMatches: { item: IndexedItem; score: number }[] = [];
  const aliasMatches: { item: IndexedItem; score: number }[] = [];
  const fuzzyMatches: { item: IndexedItem; score: number }[] = [];

  const seenIds = new Set<string>();
  const wordStartRe = spacedQuery.length >= 2 ? new RegExp(`(?:^|\\s)${escapeRegexForFuzzy(spacedQuery)}`, 'i') : null;

  // 1. First Pass: Strict exact, prefix, word-boundary, substring, exact alias, and high-confidence typo matching
  for (const item of indexedItems) {
    if (!passesFilters(item.anime)) continue;

    const id = String(item.anime.id);
    const titleRaw = (item.anime.title || '').toLowerCase();
    const engClean = cleanSpacedString((item.anime as any).englishTitle || (item.anime as any).titleEnglish || '');

    // Exact title match
    if (titleRaw === rawQuery.toLowerCase() || item.titleNorm === normQuery || (engClean && engClean === spacedQuery)) {
      exactMatches.push({ item, score: 1000 });
      seenIds.add(id);
      continue;
    }

    // Prefix or whole-word match on title / English title
    if (
      item.titleCleanSpaced.startsWith(`${spacedQuery} `) ||
      (engClean && engClean.startsWith(`${spacedQuery} `))
    ) {
      prefixMatches.push({ item, score: 920 });
      seenIds.add(id);
      continue;
    }

    if (
      item.titleCleanSpaced.startsWith(spacedQuery) ||
      (engClean && engClean.startsWith(spacedQuery)) ||
      (normQuery.length >= 3 && item.titleNorm.startsWith(normQuery)) ||
      (wordStartRe && (wordStartRe.test(item.titleCleanSpaced) || (engClean && wordStartRe.test(engClean))))
    ) {
      prefixMatches.push({ item, score: 840 });
      seenIds.add(id);
      continue;
    }

    // Substring match on title (require query >= 3 chars so short 2-char strings don't flood)
    if (normQuery.length >= 3 && (item.titleNorm.includes(normQuery) || item.titleCleanSpaced.includes(spacedQuery))) {
      substringMatches.push({ item, score: 700 });
      seenIds.add(id);
      continue;
    }

    // Alias / Romaji / Synonym match (prevent matching 2-letter acronyms inside longer queries!)
    let bestAliasScore = 0;
    for (const rawAlias of item.allAliases) {
      const aliasClean = cleanSpacedString(rawAlias);
      const aliasNorm = normalizeString(rawAlias);
      if (!aliasNorm) continue;
      if (aliasNorm === normQuery || aliasClean === spacedQuery) {
        bestAliasScore = Math.max(bestAliasScore, 760);
      } else if (aliasClean.startsWith(`${spacedQuery} `) || (normQuery.length >= 3 && aliasClean.startsWith(spacedQuery))) {
        bestAliasScore = Math.max(bestAliasScore, 720);
      } else if (normQuery.length >= 3 && aliasNorm.length >= 3 && (aliasNorm.includes(normQuery) || aliasClean.includes(spacedQuery))) {
        bestAliasScore = Math.max(bestAliasScore, 640);
      }
    }
    if (bestAliasScore > 0) {
      aliasMatches.push({ item, score: bestAliasScore });
      seenIds.add(id);
      continue;
    }

    // Tight typo check (only when query >= 4 chars, compare against title tokens & full title with >= 0.78 threshold)
    if (normQuery.length >= 4) {
      let maxSim = calculateSimilarity(normQuery, item.titleNorm);
      const titleTokens = item.titleCleanSpaced.split(' ').filter((w) => w.length >= 4);
      for (const tok of titleTokens) {
        const sim = calculateSimilarity(normQuery, tok);
        if (sim > maxSim) maxSim = sim;
      }
      if (maxSim >= 0.78) {
        fuzzyMatches.push({ item, score: maxSim });
        seenIds.add(id);
      }
    }
  }

  // 2. Second Pass: Tight Fuse.js title-only pass for multi-word typos (>= 4 chars)
  if (fuse && spacedQuery.length >= 4) {
    const fuseResults = fuse.search(spacedQuery);
    for (const result of fuseResults) {
      const item = result.item;
      const id = String(item.anime.id);
      if (seenIds.has(id)) continue;
      if (!passesFilters(item.anime)) continue;

      const fuseScore = 1 - (result.score || 0);
      if (fuseScore >= 0.74) {
        fuzzyMatches.push({ item, score: fuseScore });
        seenIds.add(id);
      }
    }
  }

  const sortBucket = (a: { item: IndexedItem; score: number }, b: { item: IndexedItem; score: number }) => {
    const scoreDiff = b.score - a.score;
    if (Math.abs(scoreDiff) > 5) return scoreDiff;
    const pA = hasValidPosterForRanking(a.item.anime) ? 1 : 0;
    const pB = hasValidPosterForRanking(b.item.anime) ? 1 : 0;
    if (pA !== pB) return pB - pA;
    const rA = parseFloat(String(a.item.anime.rating || 0)) || 0;
    const rB = parseFloat(String(b.item.anime.rating || 0)) || 0;
    return rB - rA;
  };

  exactMatches.sort(sortBucket);
  prefixMatches.sort(sortBucket);
  substringMatches.sort(sortBucket);
  aliasMatches.sort(sortBucket);
  fuzzyMatches.sort(sortBucket);

  const combinedIndexedResults = [
    ...exactMatches.map((x) => x.item),
    ...prefixMatches.map((x) => x.item),
    ...substringMatches.map((x) => x.item),
    ...aliasMatches.map((x) => x.item),
    ...fuzzyMatches.map((x) => x.item),
  ];

  return combinedIndexedResults.map((i) => i.anime);
}
