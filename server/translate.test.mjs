import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCaptionCandidates,
  resolveCueLanguage,
  translateCaptions,
} from './translate.mjs';

function makeWord(id, text, start, end, usable) {
  const w = {id, text, start, end};
  if (usable === false) w.usable = false;
  return w;
}

test('split and switch boundaries isolate phrases and exclude gap words', () => {
  const words = [
    makeWord(0, 'We', 0, 0.5),
    makeWord(1, 'waited', 0.5, 1.0),
    makeWord(2, 'Train', 1.2, 1.7),
    makeWord(3, 'arrived.', 1.7, 2.2),
    makeWord(4, 'We', 2.5, 3.0),
    makeWord(5, 'waved.', 3.0, 3.5),
    makeWord(6, 'gap', null, null, false), // Between lastShared (5) and firstAfter (7)
    makeWord(7, 'I', 4.0, 4.5),
    makeWord(8, 'walked.', 4.5, 5.0),
  ];
  const take = {language: 'en-IN', duration: 6, words};
  const cut = {
    lastShared: words[5],
    firstAfter: words[7],
    stopSeconds: 3.5,
    resumeSeconds: 4.0,
  };
  const links = [{ids: [2, 3], start: 1.2, end: 2.2, text: 'Train arrived.'}];

  const {candidates, warnings} = buildCaptionCandidates(take, cut, links, {side: 'parent'});
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    candidates.map(c => ({start: c.start, end: c.end, text: c.text, phase: c.phase})),
    [
      {start: 0, end: 1.0, text: 'We waited', phase: 'pre'},
      {start: 1.2, end: 2.2, text: 'Train arrived.', phase: 'link'},
      {start: 2.5, end: 3.5, text: 'We waved.', phase: 'pre'},
      {start: 4.0, end: 5.0, text: 'I walked.', phase: 'post'},
    ],
  );
  // Gap word between split endpoints must never leak into either side.
  for (const c of candidates) {
    assert.ok(!c.text.includes('gap'));
    assert.ok(c.end <= cut.stopSeconds || c.start >= cut.resumeSeconds);
  }
});

test('interior untimed words stay in phrase without invented times; fully untimed phrase is skipped with warning', () => {
  const words = [
    makeWord(0, 'Hello', 0, 0.5),
    makeWord(1, 'there', null, null, false),
    makeWord(2, 'friend.', 0.8, 1.4),
    makeWord(3, 'Wait', null, null, false),
    makeWord(4, 'now.', null, null, false),
  ];
  const take = {language: 'en-IN', duration: 3, words};
  const {candidates, warnings} = buildCaptionCandidates(take, null, [], {side: 'me'});
  assert.equal(candidates.length, 1);
  assert.deepEqual(
    {start: candidates[0].start, end: candidates[0].end, text: candidates[0].text},
    {start: 0, end: 1.4, text: 'Hello there friend.'},
  );
  assert.equal(warnings.length, 1);
});

test('resolveCueLanguage detects Indic script and Romanised Hindi even when labelled en-IN', () => {
  assert.deepEqual(resolveCueLanguage('en-IN', 'We waved goodbye.'), {action: 'keep'});
  assert.deepEqual(resolveCueLanguage('en-IN', 'हमने हाथ हिलाया।'), {action: 'translate', sourceLang: 'hi-IN'});
  assert.deepEqual(resolveCueLanguage('mr-IN', 'आम्ही निघालो.'), {action: 'translate', sourceLang: 'mr-IN'});
  assert.deepEqual(resolveCueLanguage('en-IN', 'Phir main ghar wapas gaya.'), {action: 'translate', sourceLang: 'hi-IN'});
  assert.deepEqual(resolveCueLanguage('hi-IN', 'Platform pe stood quietly.'), {action: 'translate', sourceLang: 'hi-IN'});
  assert.deepEqual(resolveCueLanguage('unknown', 'Train left.'), {action: 'keep_warn'});
  assert.deepEqual(resolveCueLanguage('unknown', 'ہم نے ہاتھ ہلایا۔'), {action: 'omit_warn'});
});

test('unknown-language Urdu cue is omitted with a safe warning and no API call', async () => {
  const takes = {
    me: {language: 'unknown', duration: 3, words: [makeWord(0, 'ہم', 0, 0.5), makeWord(1, 'گئے۔', 0.5, 1.2)]},
    parent: {language: 'unknown', duration: 3, words: [makeWord(0, 'We', 0, 0.5), makeWord(1, 'waved.', 0.5, 1.2)]},
  };
  const proposal = {status: 'proposed', split: {me: null, parent: null}, links: [], warnings: []};
  let fetchCalls = 0;
  const fakeFetch = async () => {
    fetchCalls++;
    throw new Error('Should not call translate API');
  };

  const {captions, warnings} = await translateCaptions(takes, proposal, {
    apiKey: 'test-key',
    fetchFn: fakeFetch,
  });

  assert.equal(fetchCalls, 0);
  assert.deepEqual(captions.me, []);
  assert.deepEqual(captions.parent, [{start: 0, end: 1.2, en: 'We waved.'}]);
  assert.equal(warnings.length, 2);
  assert.ok(!warnings.join(' ').includes('ہم'));
});

test('translateCaptions calls Sarvam Translate, caches duplicates, skips en-IN English, and omits failed cues with warning', async () => {
  const meWords = [
    makeWord(0, 'हमने', 0, 0.5),
    makeWord(1, 'देखा.', 0.5, 1.0),
    makeWord(2, 'हमने', 1.2, 1.7),
    makeWord(3, 'देखा.', 1.7, 2.2),
    makeWord(4, 'खराब.', 2.5, 3.0),
  ];
  const parentWords = [
    makeWord(0, 'We', 0, 0.5),
    makeWord(1, 'waved.', 0.5, 1.0),
    makeWord(2, 'Phir', 1.5, 2.0),
    makeWord(3, 'ghar', 2.0, 2.5),
    makeWord(4, 'gaya.', 2.5, 3.0),
  ];
  const takes = {
    me: {language: 'en-IN', duration: 4, words: meWords}, // mislabelled en-IN containing Hindi
    parent: {language: 'en-IN', duration: 4, words: parentWords}, // mixed English + Romanised Hindi
  };
  const proposal = {status: 'proposed', split: {me: null, parent: null}, links: [], warnings: []};

  const calls = [];
  const fakeFetch = async (url, opts) => {
    assert.equal(url, 'https://api.sarvam.ai/translate');
    assert.equal(opts.headers['api-subscription-key'], 'test-key');
    const body = JSON.parse(opts.body);
    assert.equal(body.model, 'sarvam-translate:v1');
    assert.equal(body.target_language_code, 'en-IN');
    calls.push(body);
    if (body.input === 'खराब.') {
      return new Response('secret provider error body', {status: 502});
    }
    if (body.input === 'हमने देखा.') {
      return new Response(JSON.stringify({translated_text: 'We watched.'}), {status: 200});
    }
    if (body.input === 'Phir ghar gaya.') {
      return new Response(JSON.stringify({translated_text: 'Then I went home.'}), {status: 200});
    }
    throw new Error(`Unexpected input: ${body.input}`);
  };

  const {captions, warnings} = await translateCaptions(takes, proposal, {
    apiKey: 'test-key',
    fetchFn: fakeFetch,
  });

  // Duplicate Hindi phrase was cached (only 3 HTTP calls: हमने देखा., खराब., Phir ghar gaya.)
  assert.equal(calls.length, 3);
  assert.deepEqual(captions.me, [
    {start: 0, end: 1.0, en: 'We watched.'},
    {start: 1.2, end: 2.2, en: 'We watched.'},
  ]);
  assert.deepEqual(captions.parent, [
    {start: 0, end: 1.0, en: 'We waved.'},
    {start: 1.5, end: 3.0, en: 'Then I went home.'},
  ]);
  assert.equal(warnings.length, 1);
  assert.ok(!warnings[0].includes('secret provider error body'));
  assert.ok(!warnings[0].includes('खराब'));
});

test('pre-split phrase crossing cut.stopSeconds is rejected with warning', () => {
  const words = [
    makeWord(0, 'Wait', 0, 0.5),
    makeWord(1, 'overlap.', 0.5, 4.2), // raw end exceeds stopSeconds
    makeWord(2, 'Later.', 4.5, 5.0),
  ];
  const take = {language: 'en-IN', duration: 6, words};
  const cut = {
    lastShared: makeWord(1, 'overlap.', 0.5, 4.2),
    firstAfter: words[2],
    stopSeconds: 3.5,
    resumeSeconds: 4.5,
  };
  const {candidates, warnings} = buildCaptionCandidates(take, cut, [], {side: 'me'});
  assert.deepEqual(candidates.map(c => c.text), ['Later.']);
  assert.equal(warnings.length, 1);
});

test('missing API key omits untranslated cues with a single safe warning', async () => {
  const takes = {
    me: {language: 'hi-IN', duration: 3, words: [makeWord(0, 'नमस्ते.', 0, 1.0), makeWord(1, 'दोस्त.', 1.2, 2.0)]},
    parent: {language: 'en-IN', duration: 2, words: [makeWord(0, 'Bye.', 0, 1.0)]},
  };
  const proposal = {status: 'proposed', split: {me: null, parent: null}, links: [], warnings: []};

  const {captions, warnings} = await translateCaptions(takes, proposal, {apiKey: ''});
  assert.deepEqual(captions.me, []);
  assert.deepEqual(captions.parent, [{start: 0, end: 1.0, en: 'Bye.'}]);
  assert.equal(warnings.length, 1);
});

function makeSequentialWords(count, startAt = 0, prefix = 'word') {
  return Array.from({length: count}, (_, i) =>
    makeWord(i, `${prefix}${i}`, startAt + i * 0.5, startAt + i * 0.5 + 0.4),
  );
}

test('maxWordsPerCue keeps 1-2 trailing words in the previous cue (21 and 22 words), splits at 23', () => {
  const w21 = makeSequentialWords(21);
  const c21 = buildCaptionCandidates({language: 'en-IN', duration: 20, words: w21}, null, [], {side: 'me'});
  assert.deepEqual(c21.warnings, []);
  assert.equal(c21.candidates.length, 1);
  assert.equal(c21.candidates[0].text.split(' ').length, 21);

  const w22 = makeSequentialWords(22);
  const c22 = buildCaptionCandidates({language: 'en-IN', duration: 20, words: w22}, null, [], {side: 'me'});
  assert.deepEqual(c22.warnings, []);
  assert.equal(c22.candidates.length, 1);
  assert.equal(c22.candidates[0].text.split(' ').length, 22);

  const w23 = makeSequentialWords(23);
  const c23 = buildCaptionCandidates({language: 'en-IN', duration: 20, words: w23}, null, [], {side: 'me'});
  assert.deepEqual(c23.warnings, []);
  assert.deepEqual(c23.candidates.map(c => c.text.split(' ').length), [20, 3]);
});

test('never merges a 1-2 word tail across a switch link or split boundary', () => {
  const pre = makeSequentialWords(20, 0, 'pre');
  const linkWords = [makeWord(20, 'bells', 10.5, 10.9), makeWord(21, 'rang', 11.0, 11.4)];
  const afterLinkPre = [makeWord(22, 'we', 11.5, 11.9), makeWord(23, 'waved', 12.0, 12.4)];
  const post = [makeWord(24, 'i', 13.0, 13.4), makeWord(25, 'walked', 13.5, 13.9)];
  const words = [...pre, ...linkWords, ...afterLinkPre, ...post];

  const take = {language: 'en-IN', duration: 15, words};
  const cut = {
    lastShared: words[23],
    firstAfter: words[24],
    stopSeconds: 12.4,
    resumeSeconds: 13.0,
  };
  const links = [{ids: [20, 21], start: 10.5, end: 11.4, text: 'bells rang'}];

  const {candidates, warnings} = buildCaptionCandidates(take, cut, links, {side: 'parent'});
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    candidates.map(c => ({phase: c.phase, count: c.text.split(' ').length, start: c.start, end: c.end})),
    [
      {phase: 'pre', count: 20, start: 0, end: 9.9},
      {phase: 'link', count: 2, start: 10.5, end: 11.4},
      {phase: 'pre', count: 2, start: 11.5, end: 12.4},
      {phase: 'post', count: 2, start: 13.0, end: 13.9},
    ],
  );
});
