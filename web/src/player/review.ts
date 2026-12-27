import type { Both, Cut, PairResult, Side, Span, TimedTake } from '../../../shared/types'

export const sides = ['me', 'parent'] as const
type Link = Both<Span>
export type Review = { split: Both<Cut | null>, rejected: number[] }

function anchor(take: TimedTake, id: number) {
  const word = take.words[id]
  if (!word || word.id !== id || word.usable === false || word.start === null || word.end === null ||
      !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < 0 ||
      word.end <= word.start || word.end > take.duration + 0.001) return null
  return word
}

// Always resolve the two IDs on the same original clock, including non-adjacent
// model proposals. Never infer the end of a word from the next word's start.
function makeCut(take: TimedTake, last: number, next: number): Cut | null {
  const lastShared = anchor(take, last)
  const firstAfter = anchor(take, next)
  if (last >= next || !lastShared || !firstAfter || lastShared.end === null ||
      firstAfter.start === null || lastShared.end > firstAfter.start || firstAfter.start >= take.duration) return null
  return { lastShared, firstAfter, stopSeconds: lastShared.end, resumeSeconds: firstAfter.start }
}

export function validCut(take: TimedTake, cut: Cut | null) {
  if (!cut) return null
  const resolved = makeCut(take, cut.lastShared.id, cut.firstAfter.id)
  return resolved && resolved.stopSeconds === cut.stopSeconds && resolved.resumeSeconds === cut.resumeSeconds
    ? resolved : null
}

export function choices(take: TimedTake, proposed: Cut | null) {
  const options: Cut[] = []
  let previous: number | undefined
  for (let id = 0; id < take.words.length; id++) {
    if (!anchor(take, id)) continue
    if (previous !== undefined) {
      const cut = makeCut(take, previous, id)
      if (cut) options.push(cut)
    }
    previous = id
  }
  const original = validCut(take, proposed)
  if (original && !options.some(c => c.lastShared.id === original.lastShared.id && c.firstAfter.id === original.firstAfter.id)) {
    options.push(original)
  }
  return options.sort((a, b) => a.stopSeconds - b.stopSeconds)
}

export function initialReview(result: PairResult): Review {
  const { takes, proposal } = result
  return {
    split: {
      me: validCut(takes.me, proposal.split.me),
      parent: validCut(takes.parent, proposal.split.parent),
    },
    rejected: [],
  }
}

function matchesSource(take: TimedTake, span: Span, cut: Cut | null) {
  const [first, last] = span.ids
  return cut && first <= last && last <= cut.lastShared.id && span.start < span.end &&
    span.end <= cut.stopSeconds && anchor(take, first)?.start === span.start && anchor(take, last)?.end === span.end
}

// Reject conflicts on either clock. The speakers may describe events in different orders.
export function validLinks(result: PairResult) {
  const { split } = initialReview(result)
  const accepted: Link[] = []
  for (const link of result.proposal.links) {
    if (sides.every(side => {
      const span = link[side]
      return matchesSource(result.takes[side], span, split[side]) &&
        !accepted.some(other => other[side].start < span.end && span.start < other[side].end)
    })) accepted.push(link)
  }
  return accepted.sort((a, b) => a.me.start - b.me.start)
}

// Recompute from the original proposal on each edit. Moving a split back can
// restore safe cues, but cannot revive a match the listener explicitly rejected.
export function applyReview(source: PairResult, review: Review): PairResult {
  const { takes, proposal } = source
  const split = {
    me: validCut(takes.me, review.split.me),
    parent: validCut(takes.parent, review.split.parent),
  }
  const links = validLinks(source).filter((link, index) => !review.rejected.includes(index) &&
    sides.every(side => matchesSource(takes[side], link[side], split[side])))
  function captions(side: Side) {
    const cut = split[side]
    return source.captions[side].filter(cue =>
      cut && cue.en.trim() && cue.start >= 0 && cue.start < cue.end && cue.end <= takes[side].duration &&
      (cue.end <= cut.stopSeconds || cue.start >= cut.resumeSeconds))
  }
  return {
    ...source,
    proposal: { ...proposal, split, links },
    captions: { me: captions('me'), parent: captions('parent') },
  }
}
