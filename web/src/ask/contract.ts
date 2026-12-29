import { z } from 'zod'
import type { AskRequest, AskResult, AskScope, EvidencePassage } from '../../../shared/ask'
import type { PairResult, Side } from '../../../shared/types'
import { validCut } from '../player/review.ts'

const side = z.enum(['me', 'parent'])
const seconds = z.number().nonnegative()
const wordId = z.int().nonnegative()
const request = z.strictObject({
  question: z.string().trim().min(1).max(300),
  scope: z.enum(['parent_ending', 'both_endings']),
})

const passage = z.strictObject({
  speaker: side,
  role: z.enum(['answer', 'context']),
  wordIds: z.tuple([wordId, wordId]),
  startSeconds: seconds,
  endSeconds: seconds,
  transcript: z.string().min(1),
  captions: z.array(z.strictObject({ start: seconds, end: seconds, en: z.string().min(1) })),
})

const response = z.strictObject({
  status: z.enum(['answered', 'partial', 'unanswered', 'needs_clarification', 'out_of_scope']),
  coverage: z.enum(['none', 'me', 'parent', 'both']),
  followUpTarget: z.enum(['me', 'parent', 'both']).nullable(),
  passages: z.array(passage).max(4),
})

export function parseAskRequest(value: unknown): AskRequest | null {
  return request.safeParse(value).data ?? null
}

// Recheck both live and curated results against the current reviewed cuts.
// Word IDs are inclusive. Untimed interior words stay in the transcript.
function matchesRecording(clip: EvidencePassage, source: PairResult, scope: AskScope) {
  const { speaker, wordIds: [first, last], startSeconds: start, endSeconds: end } = clip
  const take = source.takes[speaker]
  const cut = validCut(take, source.proposal.split[speaker])
  if (!cut || first > last || start >= end || end > take.duration) return false
  const before = last <= cut.lastShared.id && end <= cut.stopSeconds
  const after = first >= cut.firstAfter.id && start >= cut.resumeSeconds
  if (!before && !(after && (speaker === 'parent' || scope === 'both_endings'))) return false

  const a = take.words[first]
  const b = take.words[last]
  if (!a || !b || a.id !== first || b.id !== last || a.usable === false || b.usable === false ||
      a.start !== start || a.end === null || a.end <= start || a.end > end ||
      b.end !== end || b.start === null || b.start < start || b.start >= end) return false
  const text = take.words.slice(first, last + 1).map(word => word.text).join(' ').trim()
  if (!text || text !== clip.transcript) return false
  return clip.captions.every(cue =>
    cue.start >= start && cue.start < cue.end && cue.end <= end &&
    source.captions[speaker].some(original =>
      original.start === cue.start && original.end === cue.end && original.en === cue.en))
}

export function parseAskResult(value: unknown, source: PairResult, scope: AskScope | null): AskResult | null {
  if (!scope) return null
  const result = response.safeParse(value).data
  if (!result) return null
  const { status, passages, followUpTarget } = result
  if ((status === 'out_of_scope' || status === 'needs_clarification') && (passages.length || followUpTarget)) return null
  if (status === 'answered' && followUpTarget) return null

  const answers = new Set<Side>()
  const seen: EvidencePassage[] = []
  for (const clip of passages) {
    if (!matchesRecording(clip, source, scope)) return null
    const previous = seen.filter(other => other.speaker === clip.speaker)
    if (previous.length >= 2 || previous.some(other =>
      other.endSeconds > clip.startSeconds || other.wordIds[1] >= clip.wordIds[0])) return null
    seen.push(clip)
    if (clip.role === 'answer') answers.add(clip.speaker)
  }
  // Context can establish what happened without explaining why.
  if ((status === 'answered' || status === 'partial') !== (answers.size > 0)) return null
  const coverage = answers.size === 2 ? 'both' : answers.values().next().value ?? 'none'
  return result.coverage === coverage ? result : null
}
