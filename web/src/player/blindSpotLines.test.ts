import { describe, expect, it } from 'vitest'
import type { Cue, PairResult, Word } from '../../../shared/types'
import { endingLines, needsGuess, blindSpotComparison } from './blindSpotLines'

function word(id: number, text: string, start: number | null, end: number | null, usable?: false): Word {
  return usable === false ? { id, text, start, end, usable: false } : { id, text, start, end }
}

function makeResult(words: Word[], captions: Cue[], splitAfterId: number | null = 2): PairResult {
  const cut = splitAfterId === null
    ? null
    : {
        lastShared: words[splitAfterId - 1]!,
        firstAfter: words[splitAfterId]!,
        stopSeconds: words[splitAfterId - 1]!.end!,
        resumeSeconds: words[splitAfterId]!.start!,
      }
  return {
    version: 1,
    takes: {
      me: { language: 'en-IN', duration: 20, words },
      parent: { language: 'hi-IN', duration: 20, words },
    },
    proposal: {
      status: 'proposed',
      split: { me: cut, parent: cut },
      links: [],
      warnings: [],
    },
    captions: { me: captions, parent: captions },
  }
}

describe('needsGuess', () => {
  it('asks only for the parent side when no guess has been recorded yet', () => {
    expect(needsGuess('me', null)).toBe(false)
    expect(needsGuess('parent', null)).toBe(true)
    expect(needsGuess('parent', { kind: 'text', text: 'He walked home.' })).toBe(false)
    expect(needsGuess('parent', { kind: 'voice', url: 'blob:local' })).toBe(false)
    expect(needsGuess('parent', { kind: 'skipped' })).toBe(false)
    expect(needsGuess('me', { kind: 'skipped' })).toBe(false)
  })
})

describe('Blind Spot reveal', () => {
  const text = { kind: 'text', text: 'He walked home.' } as const
  const voice = { kind: 'voice', url: 'blob:local' } as const

  it('shows the first Turn back reveal automatically in either path order', () => {
    for (const guess of [text, voice]) {
      expect(blindSpotComparison(guess, 'parent', 'parent_ending', false))
        .toEqual({ guess, heardBoth: false, automatic: true })
      expect(blindSpotComparison(guess, 'parent', 'both_endings', false))
        .toEqual({ guess, heardBoth: true, automatic: true })
    }
  })

  it('reopens the original prediction on either side without another automatic reveal', () => {
    for (const side of ['me', 'parent'] as const) {
      for (const guess of [text, voice]) {
        expect(blindSpotComparison(guess, side, 'both_endings', true))
          .toEqual({ guess, heardBoth: true, automatic: false })
      }
    }
  })

  it('keeps the unheard ending hidden when revisiting after a seek', () => {
    expect(blindSpotComparison(text, 'me', 'parent_ending', true))
      .toEqual({ guess: text, heardBoth: false, automatic: false })
  })

  it('offers no comparison for absent or skipped predictions', () => {
    expect(blindSpotComparison(null, 'parent', 'parent_ending', false)).toBeNull()
    expect(blindSpotComparison({ kind: 'skipped' }, 'parent', 'both_endings', false)).toBeNull()
  })

  it('withholds the comparison until playback unlocks the ending', () => {
    expect(blindSpotComparison(text, 'parent', null, false)).toBeNull()
    expect(blindSpotComparison(voice, 'parent', null, false)).toBeNull()
  })
})

describe('endingLines', () => {
  it('returns an empty array when there is no valid cut', () => {
    const words = [word(0, 'We', 0, 0.5), word(1, 'waved.', 0.5, 1.0)]
    const result = makeResult(words, [{ start: 0, end: 1.0, en: 'We waved.' }], null)
    expect(endingLines(result, 'parent')).toEqual([])
    expect(endingLines(result, 'me')).toEqual([])
  })

  it('excludes everything before the cut and pairs cues with their original words', () => {
    const words = [
      word(0, 'Before', 0, 1.0),
      word(1, 'goodbye.', 1.0, 2.0),
      word(2, 'Maine', 3.0, 3.5),
      word(3, 'parda', 3.5, 4.0),
      word(4, 'band', 4.0, 4.5),
      word(5, 'kiya.', 4.5, 5.0),
      word(6, 'Phir', 6.0, 6.5),
      word(7, 'so', 6.5, 7.0),
      word(8, 'gayi.', 7.0, 7.5),
    ]
    const cues: Cue[] = [
      { start: 0, end: 2.0, en: 'Before goodbye.' },
      { start: 3.0, end: 5.0, en: 'I closed the curtain.' },
      { start: 6.0, end: 7.5, en: 'Then I slept.' },
    ]
    const result = makeResult(words, cues, 2)
    expect(endingLines(result, 'parent')).toEqual([
      { start: 3.0, original: 'Maine parda band kiya.', en: 'I closed the curtain.' },
      { start: 6.0, original: 'Phir so gayi.', en: 'Then I slept.' },
    ])
  })

  it('returns all after-goodbye words without en when there are no captions', () => {
    const words = [
      word(0, 'Bye', 0, 1.0),
      word(1, 'now.', 1.0, 2.0),
      word(2, 'I', 3.0, 3.4),
      word(3, 'took', 3.4, 3.8),
      word(4, 'the', 3.8, 4.0),
      word(5, 'scooter.', 4.0, 4.8),
    ]
    const result = makeResult(words, [], 2)
    expect(endingLines(result, 'parent')).toEqual([
      { start: 3.0, original: 'I took the scooter.' },
    ])
    expect('en' in endingLines(result, 'parent')[0]!).toBe(false)
  })

  it('keeps uncovered words from a missing caption cue in time order without duplicating words', () => {
    const words = [
      word(0, 'Bye', 0, 1.0),
      word(1, 'bye.', 1.0, 2.0),
      word(2, 'Started', 3.0, 3.5),
      word(3, 'walking.', 3.5, 4.0),
      word(4, 'Dropped', 5.0, 5.5),
      word(5, 'keys.', 5.5, 6.0),
      word(6, 'Went', 7.0, 7.5),
      word(7, 'home.', 7.5, 8.0),
    ]
    const cues: Cue[] = [
      { start: 3.0, end: 4.0, en: 'Started walking.' },
      // Missing cue for words 4..5
      { start: 7.0, end: 8.0, en: 'Went home.' },
    ]
    const result = makeResult(words, cues, 2)
    expect(endingLines(result, 'me')).toEqual([
      { start: 3.0, original: 'Started walking.', en: 'Started walking.' },
      { start: 5.0, original: 'Dropped keys.' },
      { start: 7.0, original: 'Went home.', en: 'Went home.' },
    ])
  })

  it('keeps untimed words in the middle of a caption cue and matches within 0.001 tolerance', () => {
    const words = [
      word(0, 'At', 0, 1.0),
      word(1, 'gate.', 1.0, 2.0),
      word(2, 'I', 2.9995, 3.4), // within 0.001 of cue.start 3.0
      word(3, 'slowly', null, null, false),
      word(4, 'turned', 3.8, 4.4),
      word(5, 'back.', 4.4, 5.0005), // within 0.001 of cue.end 5.0
    ]
    const cues: Cue[] = [{ start: 3.0, end: 5.0, en: 'I slowly turned back.' }]
    const result = makeResult(words, cues, 2)
    expect(endingLines(result, 'parent')).toEqual([
      { start: 3.0, original: 'I slowly turned back.', en: 'I slowly turned back.' },
    ])
  })

  it('handles overlapping cues without repeating any word', () => {
    const words = [
      word(0, 'Bye', 0, 1.0),
      word(1, 'now.', 1.0, 2.0),
      word(2, 'Walked', 3.0, 3.5),
      word(3, 'slowly', 3.5, 4.0),
      word(4, 'home.', 4.0, 4.5),
    ]
    const cues: Cue[] = [
      { start: 3.0, end: 4.1, en: 'Walked slowly' },
      { start: 3.4, end: 4.5, en: 'slowly home.' },
    ]
    const result = makeResult(words, cues, 2)
    const allWords = endingLines(result, 'parent').flatMap(line => line.original.split(' '))
    expect(allWords).toEqual(['Walked', 'slowly', 'home.'])
  })
})
