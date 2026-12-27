const ROLES = ['me', 'parent'];
const TRANSLATE_URL = 'https://api.sarvam.ai/translate';
const TRANSLATE_MODEL = 'sarvam-translate:v1';
const TARGET_LANG = 'en-IN';
const DEFAULT_MAX_WORDS_PER_CUE = 20;
const DEFAULT_TIMEOUT_MS = 30_000;

const SUPPORTED_SOURCE_LANGS = new Set([
  'en-IN', 'hi-IN', 'bn-IN', 'gu-IN', 'kn-IN', 'ml-IN',
  'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN',
]);

// Unicode script blocks for Indian languages (Devanagari defaults to hi-IN when
// the take's detected language is en-IN/unknown; VERIFY marathi/hindi on real runs).
const SCRIPT_DETECTORS = [
  {re: /[\u0900-\u097F]/, lang: 'hi-IN'}, // Devanagari
  {re: /[\u0980-\u09FF]/, lang: 'bn-IN'}, // Bengali
  {re: /[\u0A00-\u0A7F]/, lang: 'pa-IN'}, // Gurmukhi
  {re: /[\u0A80-\u0AFF]/, lang: 'gu-IN'}, // Gujarati
  {re: /[\u0B00-\u0B7F]/, lang: 'od-IN'}, // Odia
  {re: /[\u0B80-\u0BFF]/, lang: 'ta-IN'}, // Tamil
  {re: /[\u0C00-\u0C7F]/, lang: 'te-IN'}, // Telugu
  {re: /[\u0C80-\u0CFF]/, lang: 'kn-IN'}, // Kannada
  {re: /[\u0D00-\u0D7F]/, lang: 'ml-IN'}, // Malayalam
];

// Conservative, high-precision Romanised Hindi words that do not collide with common English.
// VERIFY effectiveness against real code-switched takes before release.
const ROMAN_HI_MARKERS = new Set([
  'aap', 'aapka', 'aapki', 'aapke', 'accha', 'achha', 'baad', 'baat', 'bahut',
  'chala', 'chali', 'chale', 'darwaza', 'darwaze', 'dekha', 'dekhi', 'dekho',
  'gaya', 'gayi', 'gaye', 'ghar', 'hain', 'humne', 'jaake', 'kaha', 'karke',
  'karne', 'kyunki', 'lekin', 'maine', 'mera', 'meri', 'mere', 'mujhe', 'nahi',
  'nahin', 'nikal', 'nikla', 'nikli', 'pehle', 'phir', 'raha', 'rahi', 'rahe',
  'thoda', 'thodi', 'tumhara', 'tumhari', 'tumhare', 'unhone', 'wala', 'wali',
  'wale', 'wapas',
]);

const validTime = t => Number.isFinite(t) && t >= 0;
const usableWord = w => validTime(w?.start) && validTime(w?.end) && w.end > w.start && w.usable !== false;

function detectScriptLanguage(text) {
  for (const {re, lang} of SCRIPT_DETECTORS) {
    if (re.test(text)) return lang;
  }
  return null;
}

function hasRomanisedHindi(text) {
  const tokens = text.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  let hits = 0;
  for (const tok of tokens) {
    if (ROMAN_HI_MARKERS.has(tok)) hits++;
  }
  return hits >= 1;
}

function isPurelyLatinScript(text) {
  return !/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text);
}

/**
 * Decide whether a phrase needs Sarvam Translate and which source_language_code to send.
 * Returns { action: 'translate', sourceLang } | { action: 'keep' } | { action: 'keep_warn' } | { action: 'omit_warn' }.
 */
export function resolveCueLanguage(takeLanguage, text) {
  const scriptLang = detectScriptLanguage(text);
  const declared = SUPPORTED_SOURCE_LANGS.has(takeLanguage) ? takeLanguage : null;

  if (scriptLang) {
    // Prefer declared non-English language when it already specifies an Indic language
    // (e.g., Devanagari labelled mr-IN should stay mr-IN).
    if (declared && declared !== 'en-IN') {
      return {action: 'translate', sourceLang: declared};
    }
    return {action: 'translate', sourceLang: scriptLang};
  }

  if (declared && declared !== 'en-IN') {
    return {action: 'translate', sourceLang: declared};
  }

  // Real test takes labelled en-IN contained Hindi; check Romanised Hindi tokens too.
  if (hasRomanisedHindi(text)) {
    return {action: 'translate', sourceLang: 'hi-IN'};
  }

  if (!isPurelyLatinScript(text)) {
    return {action: 'omit_warn'};
  }

  if (declared === 'en-IN') {
    return {action: 'keep'};
  }

  return {action: 'keep_warn'};
}

/**
 * Split a contiguous word slice into natural short phrases without breaking timing invariants.
 */
function splitIntoPhrases(words, maxWordsPerCue) {
  const phrases = [];
  let first = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = words[i + 1];
    const trailing = /[.…]{2,}$|…$/.test(word.text);
    const pause =
      i - first >= 4 &&
      usableWord(word) &&
      usableWord(next) &&
      next.start - word.end >= 1.15;
    const complete = !trailing && /[.!?।]["”']?$/.test(word.text);
    const remaining = words.length - (i + 1);
    const atLimit = i - first + 1 >= maxWordsPerCue && remaining > 2;
    if (next && !pause && !complete && !atLimit) continue;
    phrases.push(words.slice(first, i + 1));
    first = i + 1;
  }
  return phrases;
}

/**
 * Build hard word-index segments isolated at switch link and goodbye split boundaries.
 * Any words strictly between cut.lastShared.id and cut.firstAfter.id are excluded so
 * they can never leak across the branch boundary.
 */
export function segmentWords(take, cut, sideLinks, maxWordsPerCue = DEFAULT_MAX_WORDS_PER_CUE) {
  const words = Array.isArray(take?.words) ? take.words : [];
  if (words.length === 0) return [];

  const ranges = [];
  if (cut && Number.isInteger(cut.lastShared?.id) && Number.isInteger(cut.firstAfter?.id)) {
    const preEnd = Math.min(cut.lastShared.id, words.length - 1);
    const postStart = Math.max(cut.firstAfter.id, 0);

    // Partition pre-split portion around accepted non-overlapping links.
    const sortedLinks = (Array.isArray(sideLinks) ? sideLinks : [])
      .filter(s => Array.isArray(s?.ids) && Number.isInteger(s.ids[0]) && Number.isInteger(s.ids[1]))
      .filter(s => s.ids[0] >= 0 && s.ids[0] <= s.ids[1] && s.ids[1] <= preEnd)
      .sort((a, b) => a.ids[0] - b.ids[0]);

    let cursor = 0;
    for (const link of sortedLinks) {
      if (link.ids[0] < cursor) continue; // Defensive against overlapping input
      if (cursor < link.ids[0]) {
        ranges.push({startIdx: cursor, endIdx: link.ids[0] - 1, phase: 'pre'});
      }
      ranges.push({startIdx: link.ids[0], endIdx: link.ids[1], phase: 'link', link});
      cursor = link.ids[1] + 1;
    }
    if (cursor <= preEnd) {
      ranges.push({startIdx: cursor, endIdx: preEnd, phase: 'pre'});
    }

    if (postStart <= words.length - 1) {
      ranges.push({startIdx: postStart, endIdx: words.length - 1, phase: 'post'});
    }
  } else {
    ranges.push({startIdx: 0, endIdx: words.length - 1, phase: 'whole'});
  }

  const output = [];
  for (const range of ranges) {
    const slice = words.slice(range.startIdx, range.endIdx + 1);
    if (!slice.length) continue;
    const chunks = range.phase === 'link' ? [slice] : splitIntoPhrases(slice, maxWordsPerCue);
    for (const chunk of chunks) {
      output.push({words: chunk, phase: range.phase, link: range.link ?? null});
    }
  }
  return output;
}

/**
 * Convert segmented words into timed phrase candidates, omitting untimed or
 * boundary-violating phrases rather than inventing timestamps or leaking speech.
 */
export function buildCaptionCandidates(take, cut, sideLinks, {side, maxWordsPerCue = DEFAULT_MAX_WORDS_PER_CUE} = {}) {
  const segments = segmentWords(take, cut, sideLinks, maxWordsPerCue);
  const candidates = [];
  const warnings = [];
  const EPS = 0.001;

  for (const seg of segments) {
    const text = seg.words.map(w => w.text).join(' ').trim();
    if (!text) continue;

    // Interior untimed words stay in the phrase text; endpoints come only from usable timed words.
    const anchors = seg.words.filter(usableWord);
    if (anchors.length === 0) {
      warnings.push(`${side} skipped an untimed caption phrase.`);
      continue;
    }

    const start = anchors[0].start;
    const end = anchors.at(-1).end;

    if (!validTime(start) || !validTime(end) || end <= start || end > take.duration + EPS) {
      warnings.push(`${side} skipped a caption with invalid timing.`);
      continue;
    }

    if (cut) {
      if ((seg.phase === 'pre' || seg.phase === 'link') && end > cut.stopSeconds + EPS) {
        warnings.push(`${side} skipped a pre-split caption crossing the split boundary.`);
        continue;
      }
      if (seg.phase === 'post' && start < cut.resumeSeconds - EPS) {
        warnings.push(`${side} skipped a post-split caption crossing the split boundary.`);
        continue;
      }
    }

    if (seg.phase === 'link' && seg.link) {
      if (start < seg.link.start - EPS || end > seg.link.end + EPS) {
        warnings.push(`${side} skipped a switch caption outside its link bounds.`);
        continue;
      }
    }

    candidates.push({
      start,
      end: Math.min(end, take.duration),
      text,
      phase: seg.phase,
    });
  }

  return {candidates, warnings};
}

async function callSarvamTranslate({input, sourceLang, apiKey, fetchFn, timeoutMs, signal}) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const response = await fetchFn(TRANSLATE_URL, {
    method: 'POST',
    redirect: 'error',
    signal: combined,
    headers: {
      'api-subscription-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      input,
      source_language_code: sourceLang,
      target_language_code: TARGET_LANG,
      model: TRANSLATE_MODEL,
    }),
  });
  if (!response.ok) {
    throw new Error(`Translate failed (HTTP ${response.status}).`);
  }
  const data = await response.json();
  const translated = typeof data?.translated_text === 'string' ? data.translated_text.trim() : '';
  if (!translated) {
    throw new Error('Translate returned empty text.');
  }
  return translated;
}

/**
 * Translate timed caption cues for both sides into English.
 * Leaves failed cues out and appends safe warnings (no transcript text or provider bodies).
 */
export async function translateCaptions(
  takes,
  proposal,
  {
    apiKey = process.env.SARVAM_API_KEY?.trim(),
    fetchFn = globalThis.fetch,
    cache = new Map(),
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxWordsPerCue = DEFAULT_MAX_WORDS_PER_CUE,
    signal,
  } = {},
) {
  const captions = {me: [], parent: []};
  const warnings = [];
  let missingKeyWarned = false;

  for (const side of ROLES) {
    const take = takes?.[side];
    if (!take) {
      warnings.push(`${side} captions unavailable.`);
      continue;
    }
    const cut = proposal?.split?.[side] ?? null;
    const sideLinks = (Array.isArray(proposal?.links) ? proposal.links : [])
      .map(link => link?.[side])
      .filter(Boolean);

    const built = buildCaptionCandidates(take, cut, sideLinks, {side, maxWordsPerCue});
    warnings.push(...built.warnings);

    for (const cand of built.candidates) {
      if (signal?.aborted) {
        const err = new Error('Translation cancelled.');
        err.code = 'JOB_CANCELLED';
        throw err;
      }

      const decision = resolveCueLanguage(take.language, cand.text);
      if (decision.action === 'keep') {
        captions[side].push({start: cand.start, end: cand.end, en: cand.text});
        continue;
      }
      if (decision.action === 'omit_warn') {
        warnings.push(`${side} omitted a cue in an unsupported or unknown script.`);
        continue;
      }
      if (decision.action === 'keep_warn') {
        captions[side].push({start: cand.start, end: cand.end, en: cand.text});
        warnings.push(`${side} kept a cue untranslated because source language is unknown.`);
        continue;
      }

      const cacheKey = `${decision.sourceLang}\0${cand.text}`;
      if (cache.has(cacheKey)) {
        captions[side].push({start: cand.start, end: cand.end, en: cache.get(cacheKey)});
        continue;
      }

      if (!apiKey) {
        if (!missingKeyWarned) {
          warnings.push('Translation unavailable: SARVAM_API_KEY is not set.');
          missingKeyWarned = true;
        }
        continue;
      }

      try {
        const en = await callSarvamTranslate({
          input: cand.text,
          sourceLang: decision.sourceLang,
          apiKey,
          fetchFn,
          timeoutMs,
          signal,
        });
        cache.set(cacheKey, en);
        captions[side].push({start: cand.start, end: cand.end, en});
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') {
          const cancelErr = new Error('Translation cancelled.');
          cancelErr.code = 'JOB_CANCELLED';
          throw cancelErr;
        }
        warnings.push(`${side} omitted a caption cue because translation failed.`);
      }
    }
  }

  return {captions, warnings};
}
