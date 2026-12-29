import { describe, expect, it } from 'vitest'
import type { AskResult, EvidencePassage } from '../../../shared/ask'
import fixture from '../../../shared/fixture.json'
import { parseJob } from '../job'
import { parseAskRequest, parseAskResult } from './contract'

const job = parseJob(fixture)
if (job?.state !== 'ready') throw new Error('Expected a ready pair')
const source = job.result

const bells: EvidencePassage = {
  speaker: 'me', role: 'answer', wordIds: [0, 1], startSeconds: 0, endSeconds: 1.5,
  transcript: 'Bells rang.', captions: [source.captions.me[0]!],
}
const walked: EvidencePassage = {
  speaker: 'parent', role: 'answer', wordIds: [6, 7], startSeconds: 6, endSeconds: 7.5,
  transcript: 'I walked.', captions: [source.captions.parent[3]!],
}
const boarded: EvidencePassage = {
  speaker: 'me', role: 'answer', wordIds: [4, 5], startSeconds: 4, endSeconds: 5.5,
  transcript: 'I boarded.', captions: [],
}

function answer(clip: EvidencePassage): AskResult {
  return { status: 'answered', coverage: clip.speaker, followUpTarget: null, passages: [clip] }
}

describe('memory questions', () => {
  it.each(['What happened?', 'पापा ने क्या किया?', 'Papa ne kya kiya?', 'a'.repeat(300)])(
    'preserves the original question after trimming %#', question => {
      expect(parseAskRequest({ question: ' ' + question + ' ', scope: 'parent_ending' }))
        .toEqual({ question, scope: 'parent_ending' })
    })

  it('rejects empty, oversized and unscoped requests and keeps guesses out', () => {
    const valid = { question: 'Why?', scope: 'both_endings' }
    for (const extra of [{ question: '  ' }, { question: 'a'.repeat(301) }, { scope: null },
      { guess: 'private' }, { audio: 'blob:private' }, { transcript: 'invented' }]) {
      expect(parseAskRequest({ ...valid, ...extra })).toBeNull()
    }
  })
})

describe('memory evidence', () => {
  it('allows shared evidence and only the endings released by the player', () => {
    expect(parseAskResult(answer(bells), source, null)).toBeNull()
    expect(parseAskResult(answer(bells), source, 'parent_ending')).toEqual(answer(bells))
    expect(parseAskResult(answer(walked), source, 'parent_ending')).toEqual(answer(walked))
    expect(parseAskResult(answer(boarded), source, 'parent_ending')).toBeNull()
    expect(parseAskResult(answer(boarded), source, 'both_endings')).toEqual(answer(boarded))
    const both = { ...answer(bells), passages: [bells, walked], coverage: 'both' }
    expect(parseAskResult(both, source, 'parent_ending')).toEqual(both)
  })

  it('excludes context from coverage and rejects claims unsupported by answer passages', () => {
    const context = { ...walked, role: 'context' }
    const why = { status: 'unanswered', passages: [context], coverage: 'none', followUpTarget: 'parent' }
    const partial = { ...why, status: 'partial', passages: [bells, context], coverage: 'me' }
    expect(parseAskResult(why, source, 'parent_ending')).toEqual(why)
    expect(parseAskResult(partial, source, 'parent_ending')).toEqual(partial)
    for (const invalid of [{ ...why, status: 'answered' }, { ...why, passages: [walked] },
      { ...partial, coverage: 'both' }, { ...answer(bells), summary: 'He was lonely' },
      { ...why, status: 'needs_clarification' }, { ...why, status: 'out_of_scope' },
      { state: 'failed', code: 'SEARCH_TIMEOUT' }]) {
      expect(parseAskResult(invalid, source, 'both_endings')).toBeNull()
    }
  })

  it('rejects tampered passages, bad boundaries, missing anchors and overlapping excerpts', () => {
    const wrongCaption = { ...walked, captions: [source.captions.parent[2]!] }
    expect(parseAskResult(answer(wrongCaption), source, 'both_endings')).toBeNull()
    for (const changes of [{ speaker: 'parent' }, { wordIds: [1, 0] }, { wordIds: [0, 10] },
      { startSeconds: -1 }, { endSeconds: Infinity }, { endSeconds: 6.1 }, { endSeconds: 1 },
      { transcript: 'A story.' }, { captions: walked.captions }, { role: 'guess' }]) {
      const data = { ...answer(bells), passages: [{ ...bells, ...changes }] }
      expect(parseAskResult(data, source, 'both_endings')).toBeNull()
    }
    const invalid = structuredClone(source)
    invalid.takes.me.words[0]!.start = null
    expect(parseAskResult(answer(bells), invalid, 'both_endings')).toBeNull()
    expect(parseAskResult({ ...answer(bells), passages: [bells, bells] }, source, 'both_endings')).toBeNull()
    const crossing: EvidencePassage = {
      ...bells, wordIds: [0, 5], endSeconds: 5.5, transcript: 'Bells rang. We waved. I boarded.',
    }
    expect(parseAskResult(answer(crossing), source, 'both_endings')).toBeNull()
  })
})
