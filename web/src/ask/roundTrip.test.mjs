import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { EvidenceError, parseQuestion, resolveSelection, searchSegments } from '../../../server/ask.mjs'
import { parseRelease } from '../example'
import { prepareTrainQuestions } from './exampleQuestions'
import { parseAskRequest, parseAskResult } from './contract'

const manifest = JSON.parse(readFileSync(new URL('../../public/example/story.json', import.meta.url), 'utf8'))
const source = parseRelease(manifest).result
const questions = prepareTrainQuestions(source)

// Simulate only the model's choice of segment IDs. The server must be able to
// reconstruct every reviewed clip, and the browser must accept its JSON response.
it.each(['parent_ending', 'both_endings'])('round-trips reviewed questions through both validators in %s', scope => {
  const segments = searchSegments(source, scope)
  const items = questions(source, scope).pages.flat()
  expect(items).toHaveLength(scope === 'parent_ending' ? 7 : 8)
  for (const { question, result } of items) {
    const input = parseAskRequest({ question, scope })
    expect(parseQuestion(input)).toEqual({ question, scope })
    const evidence = result.passages.map(({ speaker, role, wordIds: [first, last] }) => ({
      speaker, role,
      startSegmentId: segments.find(s => s.speaker === speaker && s.first.id === first)?.id,
      endSegmentId: segments.find(s => s.speaker === speaker && s.last.id === last)?.id,
    }))
    const { status, followUpTarget } = result
    const response = resolveSelection({ status, followUpTarget, evidence }, segments, source)
    expect(parseAskResult(JSON.parse(JSON.stringify(response)), source, scope), question).toEqual(result)
  }
})

it('rejects a later ending at both boundaries even if its clip is otherwise valid', () => {
  const selection = {
    status: 'answered', followUpTarget: null,
    evidence: [{ speaker: 'me', role: 'answer', startSegmentId: 'me_132', endSegmentId: 'me_156' }],
  }
  const response = resolveSelection(selection, searchSegments(source, 'both_endings'), source)
  expect(parseAskResult(response, source, 'both_endings')).toEqual(response)
  expect(parseAskResult(response, source, 'parent_ending')).toBeNull()
  const restricted = searchSegments(source, 'parent_ending')
  expect(() => resolveSelection(selection, restricted, source)).toThrow(EvidenceError)
})
