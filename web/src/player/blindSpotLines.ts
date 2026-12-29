import type { PairResult, Side, Word } from '../../../shared/types'
import type { AskScope } from '../../../shared/ask'
import { validCut } from './review'

export type Guess =
  | { kind: 'text', text: string }
  | { kind: 'voice', url: string }
  | { kind: 'skipped' }

export type Line = { start: number, original: string, en?: string }

const EPS = 0.001

function isTimed(word: Word): word is Word & { start: number, end: number } {
  return word.usable !== false &&
    word.start !== null &&
    word.end !== null &&
    Number.isFinite(word.start) &&
    Number.isFinite(word.end) &&
    word.end > word.start
}

// Ask only for the other person's ending, and only once.
export function needsGuess(side: Side, guess: Guess | null): boolean {
  return side === 'parent' && guess === null
}

// A seek can reach the closing screen without having heard the ending.
// Reuse the player's completion scope and interrupt the story only once.
export function revealGuess(guess: Guess | null, side: Side, scope: AskScope | null, seen: boolean) {
  if (seen || !scope || side !== 'parent' || !guess || guess.kind === 'skipped') return null
  return guess
}

export function endingLines(result: PairResult, side: Side): Line[] {
  const take = result.takes[side]
  const cut = validCut(take, result.proposal.split[side])
  if (!cut) return []

  const postWords = take.words.filter(word => word.id >= cut.firstAfter.id)
  if (!postWords.length) return []

  const used = new Set<number>()
  const entries: Array<Line & { order: number }> = []

  const postCues = result.captions[side]
    .filter(cue => cue.start >= cut.resumeSeconds && cue.end > cue.start)
    .slice()
    .sort((a, b) => a.start - b.start)

  for (const cue of postCues) {
    let firstIdx = -1
    let lastIdx = -1
    for (let i = 0; i < postWords.length; i++) {
      const word = postWords[i]!
      if (used.has(word.id) || !isTimed(word)) continue
      if (word.start >= cue.start - EPS && word.end <= cue.end + EPS) {
        if (firstIdx === -1) firstIdx = i
        lastIdx = i
      }
    }
    if (firstIdx === -1) continue

    const spanWords: Word[] = []
    for (let i = firstIdx; i <= lastIdx; i++) {
      const word = postWords[i]!
      if (used.has(word.id)) continue
      used.add(word.id)
      spanWords.push(word)
    }
    if (!spanWords.length) continue

    const original = spanWords.map(w => w.text).join(' ').trim()
    if (!original) continue
    entries.push({ start: cue.start, original, en: cue.en, order: spanWords[0]!.id })
  }

  // Group any remaining uncovered words in order so failed translations never erase speech.
  let run: Word[] = []
  let lastEnd = cut.resumeSeconds

  function flushRun() {
    if (!run.length) return
    const original = run.map(w => w.text).join(' ').trim()
    if (original) {
      const timed = run.find(isTimed)
      entries.push({ start: timed ? timed.start : lastEnd, original, order: run[0]!.id })
    }
    run = []
  }

  for (const word of postWords) {
    if (used.has(word.id)) {
      flushRun()
      if (isTimed(word)) lastEnd = Math.max(lastEnd, word.end)
    } else {
      run.push(word)
    }
  }
  flushRun()

  entries.sort((a, b) => (a.start - b.start) || (a.order - b.order))
  return entries.map(({ start, original, en }) => (en === undefined ? { start, original } : { start, original, en }))
}
