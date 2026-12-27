import type { Cue, Side } from '../../../shared/types'

export type Question = {
  cue?: Cue
  text: string
}

// Choose a short, intact English cue within a continuously heard interval.
// Keep its source times for replay, including when the text is translated.
export function heardPhrase(cues: Cue[], from: number, until: number) {
  let choice: Cue | undefined
  for (const cue of cues) {
    const phrase = cue.en.trim()
    if (cue.start < from || cue.end > until || cue.start >= cue.end) continue
    if (phrase.length > 100 || !/\p{L}.*\s+.*\p{L}/u.test(phrase) || phrase.includes('?')) continue
    if (!choice || cue.end > choice.end) choice = cue
  }
  return choice
}

export function followUp(side: Side, cue?: Cue): Question {
  if (!cue) return { text: 'What else do you remember about what happened next?' }
  const text = side === 'me'
    ? 'What was happening on your side just then?'
    : 'What do you remember most about that moment?'
  return { cue, text }
}
