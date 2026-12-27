import { describe, expect, it, vi } from 'vitest'
import fixture from '../../../shared/fixture.json'
import { parseJob } from '../job'
import { Playback } from './playback'
import { applyReview, choices, initialReview, validCut, validLinks } from './review'

function story() {
  const job = parseJob(fixture)
  if (job?.state !== 'ready') throw new Error('Fixture should be ready')
  return job.result
}

describe('goodbye review', () => {
  it('offers source word boundaries on independent clocks, preserving zero and gaps', () => {
    const { takes, proposal } = story()
    const options = choices(takes.me, proposal.split.me)
    expect(options.map(c => [c.stopSeconds, c.resumeSeconds])).toEqual([
      [0.75, 0.75], [1.5, 2], [2.75, 2.75], [3.5, 4], [4.75, 4.75],
    ])
    expect(options[0]?.lastShared.start).toBe(0)
    expect(choices(takes.parent, null).at(-1)?.resumeSeconds).toBe(6.75)
  })

  it('preserves proposed gaps that skip timed words without inventing additional gaps', () => {
    const { takes, proposal } = story()
    const cut = { ...proposal.split.me!, lastShared: takes.me.words[1]!, stopSeconds: 1.5 }
    expect(choices(takes.me, cut).filter(c => c.lastShared.id === 1).map(c => c.resumeSeconds)).toEqual([2, 4])
  })

  it('omits untimed and unusable endpoints without renumbering words', () => {
    const { takes, proposal } = story()
    takes.me.words[1]!.start = null
    takes.me.words[2]!.end = null
    takes.me.words[3]!.usable = false
    const options = choices(takes.me, proposal.split.me)
    expect(options.map(c => [c.lastShared.id, c.firstAfter.id])).toEqual([[0, 4], [4, 5]])
    expect(validCut(takes.me, proposal.split.me)).toBeNull()
    expect(takes.me.words).toHaveLength(6)
  })

  it('refuses overlapping endpoints, stale times, reversed IDs and out-of-bounds words', () => {
    const { takes, proposal } = story()
    const cut = proposal.split.me!
    expect(validCut(takes.me, { ...cut, stopSeconds: 3 })).toBeNull()
    expect(validCut(takes.me, { ...cut, firstAfter: cut.lastShared })).toBeNull()
    takes.me.words[4]!.start = 3.4
    expect(choices(takes.me, cut).some(c => c.lastShared.id === 3)).toBe(false)
    expect(validCut(takes.me, { ...cut, resumeSeconds: 3.4 })).toBeNull()
    takes.me.words[4]!.end = 10
    expect(choices(takes.me, cut).some(c => c.lastShared.id === 4)).toBe(false)
  })

  it('requires a deliberate choice for a missing cut and supports a retake when none exists', () => {
    const source = story()
    source.proposal.split.parent = null
    const draft = initialReview(source)
    expect(applyReview(source, draft).proposal.split.parent).toBeNull()
    expect(validLinks(source)).toEqual([])
    const [cut] = choices(source.takes.parent, null)
    draft.split.parent = cut!
    expect(applyReview(source, draft).proposal.split.parent?.stopSeconds).toBe(0.75)
    source.takes.parent.words = source.takes.parent.words.slice(0, 1)
    expect(choices(source.takes.parent, cut!)).toEqual([])
  })

  it.each(['me', 'parent'] as const)('removes a match crossed by a new %s split without mutating source data', side => {
    const source = story()
    const draft = initialReview(source)
    draft.split[side] = choices(source.takes[side], null)[0]!
    const result = applyReview(source, draft)
    expect(result.proposal.links).toEqual([])
    expect(result.captions[side].some(c => c.start < 0.75 && c.end > 0.75)).toBe(false)
    expect(source).toEqual(fixture.result)
    expect(applyReview(source, initialReview(source)).proposal.links).toHaveLength(1)
  })

  it('keeps explicit rejections across boundary changes and leaves both endings playable', () => {
    const source = story()
    const draft = initialReview(source)
    draft.rejected = [0]
    draft.split.me = choices(source.takes.me, null)[1]!
    draft.split.parent = choices(source.takes.parent, null)[3]!
    const result = applyReview(source, draft)
    const start = vi.fn(() => ({ started: 0, stop: vi.fn() }))
    const player = new Playback(result, { now: () => 0, start, close: vi.fn() }, vi.fn())
    player.switchSide()
    expect(start).not.toHaveBeenCalled()
    player.seek(1.5)
    player.follow('me')
    expect(start).toHaveBeenLastCalledWith('me', 2, 6, expect.any(Function), expect.any(Function))
    player.backToGoodbye()
    player.follow('parent')
    expect(start).toHaveBeenLastCalledWith('parent', 4, 8, expect.any(Function), expect.any(Function))
  })

  it.each(['me', 'parent'] as const)('discards a second link overlapping on the %s clock alone', side => {
    const source = story()
    const other = side === 'me' ? 'parent' : 'me'
    const link = structuredClone(source.proposal.links[0]!)
    link[other] = other === 'me'
      ? { ids: [2, 3], start: 2, end: 3.5, text: 'We waved.' }
      : { ids: [0, 1], start: 0, end: 1.5, text: 'We waited.' }
    source.proposal.links.push(link)
    expect(validLinks(source)).toHaveLength(1)
    expect(applyReview(source, { ...initialReview(source), rejected: [0] }).proposal.links).toHaveLength(0)
  })

  it('discards gap captions and crossing cues before building a new question', () => {
    const source = story()
    source.captions.me.push({ start: 1.55, end: 1.8, en: 'In the gap.' })
    const draft = initialReview(source)
    draft.split.me = choices(source.takes.me, null)[1]!
    expect(applyReview(source, draft).captions.me.some(c => c.en === 'In the gap.')).toBe(false)
    draft.split.me = choices(source.takes.me, null).at(-1)!
    const result = applyReview(source, draft)
    expect(result.captions.me.some(c => c.en === 'I boarded.')).toBe(false)
    let finish = () => {}
    const player = new Playback(result, {
      now: () => 0, close: vi.fn(),
      start(_side, _from, _until, ended) {
        finish = ended
        return { started: 0, stop: vi.fn() }
      },
    }, vi.fn())
    player.seek(4.75)
    player.follow('me')
    finish()
    expect(player.view().question?.text).toContain('What else')
    expect(player.view().question?.cue).toBeUndefined()
  })
})
