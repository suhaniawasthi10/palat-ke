import { describe, expect, it, vi } from 'vitest'
import fixture from '../../../shared/fixture.json'
import type { PairResult } from '../../../shared/types'
import { parseJob } from '../job'
import type { AudioOutput } from './audio'
import { Playback } from './playback'

function story() {
  const job = parseJob(fixture)
  if (job?.state !== 'ready') throw new Error('Expected a ready job')
  return job.result
}

function setup(result: PairResult = story()) {
  let now = 0
  let active = 0
  const start = vi.fn<AudioOutput['start']>(() => {
    active++
    return { started: now, stop: () => { active-- } }
  })
  const audio = { now: () => now, start, close: vi.fn() }
  const player = new Playback(result, audio, vi.fn())
  return {
    player, audio,
    advance(seconds: number) { now += seconds },
    active: () => active,
    latest() {
      const call = start.mock.calls.at(-1)
      if (!call) throw new Error('Expected a source to start')
      const [side, from, until, ended, failed] = call
      return { side, from, until, ended, failed }
    },
  }
}

describe('Ask the Memory reveal rules', () => {
  it('keeps search locked while a guess is pending, submitted or skipped before playback finishes', () => {
    const { player, latest } = setup()
    player.backToGoodbye()
    expect(player.memoryScope(false)).toBeNull()
    player.follow('me')
    latest().ended()
    expect(player.memoryScope(false)).toBeNull()
    expect(player.memoryScope(true)).toBeNull()
    player.follow('parent')
    expect(player.memoryScope(true)).toBeNull()
    latest().ended()
    expect(player.memoryScope(false)).toBeNull()
    expect(player.memoryScope(true)).toBe('both_endings')
  })

  it('unlocks only the heard ending, survives pause and replay, and resets on disposal', () => {
    const { player, latest, advance } = setup()
    player.backToGoodbye()
    player.follow('parent')
    advance(0.4)
    player.pause()
    expect(player.memoryScope(true)).toBeNull()
    player.toggle()
    latest().ended()
    expect(player.memoryScope(true)).toBe('parent_ending')
    player.replayPhrase()
    latest().ended()
    expect(player.memoryScope(true)).toBe('parent_ending')
    player.follow('me')
    expect(player.memoryScope(true)).toBeNull()
    latest().ended()
    expect(player.memoryScope(true)).toBe('both_endings')
    player.dispose()
    expect(player.memoryScope(true)).toBeNull()
    expect(setup().player.memoryScope(true)).toBeNull()
  })

  it('ignores interrupted, failed and stale audio, including visits before goodbye', () => {
    const { player, latest } = setup()
    player.switchSide()
    latest().ended()
    player.backToGoodbye()
    player.follow('parent')
    const failed = latest()
    failed.failed()
    failed.ended()
    player.toggle()
    const interrupted = latest()
    player.backToGoodbye()
    interrupted.ended()
    player.follow('me')
    latest().ended()
    expect(player.memoryScope(true)).toBeNull()
  })

  it('does not count a seek to or near the end as completing a reveal', () => {
    const { player, latest } = setup()
    player.backToGoodbye()
    player.follow('parent')
    player.seek(8)
    expect(player.view().kind).toBe('question')
    expect(player.memoryScope(true)).toBeNull()
    player.follow('parent')
    player.seek(7.8)
    latest().ended()
    expect(player.memoryScope(true)).toBeNull()
    player.follow('parent')
    latest().ended()
    player.follow('me')
    player.seek(6)
    expect(player.memoryScope(true)).toBe('parent_ending')
  })
})

describe('goodbye and the next call', () => {
  it('requires a choice and plays each continuation on its own clock', () => {
    const { player, audio, latest, active } = setup()
    player.follow('parent')
    expect(audio.start).not.toHaveBeenCalled()
    player.toggle()
    latest().ended()
    expect(active()).toBe(0)
    expect(player.view()).toMatchObject({ atGoodbye: true, question: null, caption: undefined })

    player.follow('me')
    expect(latest()).toMatchObject({ side: 'me', from: 4, until: 6 })
    expect(player.view()).toMatchObject({ caption: 'I boarded.', atGoodbye: false, question: null })
    player.switchSide()
    expect(player.view().side).toBe('me')
    latest().ended()
    expect(player.view().question?.cue?.en).toBe('I boarded.')
    player.follow('parent')
    expect(latest()).toMatchObject({ side: 'parent', from: 6, until: 8 })
    expect(player.view()).toMatchObject({ caption: 'I walked.', question: null })
    latest().ended()
    expect(player.view().question?.cue?.en).toBe('I walked.')
    expect(active()).toBe(0)
  })

  it('keeps the ending selected across pause and resumes only the remaining audio', () => {
    const { player, latest, advance } = setup()
    player.seek(3.5)
    player.follow('parent')
    advance(0.75)
    player.toggle()
    advance(5)
    expect(player.view().position).toBe(6.75)
    player.toggle()
    expect(latest()).toMatchObject({ from: 6.75, until: 8 })
    latest().ended()
    player.replayPhrase()
    expect(latest()).toMatchObject({ side: 'parent', from: 6, until: 7.5 })
    latest().ended()
    expect(player.view()).toMatchObject({ kind: 'question', playing: false })
    expect(player.view().question?.cue?.en).toBe('I walked.')
  })

  it('keeps the other choice and ignores a stale replay after changing paths', () => {
    const { player, latest, active } = setup()
    player.seek(3.5)
    player.follow('me')
    latest().ended()
    player.replayPhrase()
    const stale = latest()
    player.follow('parent')
    stale.ended()
    expect(active()).toBe(1)
    expect(player.view()).toMatchObject({ kind: 'ending', side: 'parent', question: null })
    const interrupted = latest()
    player.backToGoodbye()
    interrupted.ended()
    expect(active()).toBe(0)
    expect(player.view().atGoodbye).toBe(true)
    player.toggle()
    expect(latest()).toMatchObject({ side: 'me', from: 0, until: 3.5 })
  })

  it('plays a valid path with zero links and blocks an unresolved continuation', () => {
    const result = story()
    result.proposal.links = []
    result.proposal.split.parent = null
    const { player, audio, latest } = setup(result)
    player.seek(3.5)
    expect(player.canFollow('parent')).toBe(false)
    player.follow('parent')
    expect(audio.start).not.toHaveBeenCalled()
    player.follow('me')
    expect(latest().from).toBe(4)
  })

  it('uses the neutral question after skipping part of the only cue', () => {
    const { player, latest, active } = setup()
    player.seek(3.5)
    player.follow('me')
    player.seek(4.5)
    latest().ended()
    expect(player.view().question).toEqual({ text: 'What else do you remember about what happened next?' })
    player.replayPhrase()
    expect(active()).toBe(0)
  })

  it('retains an earlier heard cue across a seek and excludes the skipped one', () => {
    const result = story()
    const heard = { start: 4, end: 4.8, en: 'The train left.' }
    result.captions.me = [heard, { start: 5, end: 5.75, en: 'I sat down.' }]
    const { player, advance, latest } = setup(result)
    player.seek(3.5)
    player.follow('me')
    advance(0.9)
    player.seek(6)
    expect(player.view().question?.cue).toEqual(heard)
    player.replayPhrase()
    expect(latest()).toMatchObject({ from: 4, until: 4.8 })
  })

  it('never quotes a caption that crosses the split or extends beyond the file', () => {
    const result = story()
    result.captions.parent = [
      { start: 5.8, end: 6.5, en: 'Too early.' },
      { start: 7, end: 8.5, en: 'Too late.' },
    ]
    const { player, latest } = setup(result)
    player.seek(3.5)
    player.follow('parent')
    expect(player.view().caption).toBeUndefined()
    latest().ended()
    expect(player.view().question?.cue).toBeUndefined()
  })
})

describe('two independent playback clocks', () => {
  it('plays only the paired span and returns to the exact paused bookmark', () => {
    const { player, latest, active, advance } = setup()
    player.seek(0.812345)
    player.switchSide()
    expect(latest()).toMatchObject({ side: 'parent', from: 2, until: 3.5 })
    advance(0.25)
    expect(player.view().times).toEqual({ me: 0.812345, parent: 2.25 })
    advance(1.25)
    latest().ended()
    expect(player.view()).toMatchObject({ side: 'me', position: 0.812345, playing: false })
    expect(active()).toBe(0)
  })

  it('continues from the audio clock, even when the end callback is delayed', () => {
    const { player, latest, advance, active } = setup()
    player.toggle()
    advance(0.735)
    player.switchSide()
    advance(4)
    expect(player.view().position).toBe(3.5)
    latest().ended()
    expect(latest()).toMatchObject({ side: 'me', from: 0.735, until: 3.5 })
    expect(active()).toBe(1)
  })

  it('pauses the visit, bounds seeks, and allows an early return while paused', () => {
    const { player, latest, advance } = setup()
    player.toggle()
    advance(0.25)
    player.switchSide()
    advance(0.75)
    player.toggle()
    advance(1)
    expect(player.view()).toMatchObject({ position: 2.75, playing: false })
    player.seek(-1)
    expect(player.view().position).toBe(2)
    player.toggle()
    expect(latest()).toMatchObject({ from: 2, until: 3.5 })
    player.toggle()
    player.switchSide()
    expect(player.view()).toMatchObject({ side: 'me', position: 0.25, playing: false })
  })

  it('discards old callbacks after rapid taps, a seek and disposal', () => {
    const { player, latest, audio, active } = setup()
    player.toggle()
    for (let i = 0; i < 20; i++) {
      const stale = latest()
      player.switchSide()
      stale.ended()
      stale.failed()
      expect(active()).toBe(1)
      expect(player.view().error).toBe(false)
    }
    const old = latest()
    player.seek(2.5)
    old.ended()
    expect(player.view()).toMatchObject({ position: 2.5, playing: true })
    const final = latest()
    player.dispose()
    final.ended()
    expect(active()).toBe(0)
    expect(audio.close).toHaveBeenCalledOnce()
  })

  it('does not offer a switch outside the matched interval or with zero links', () => {
    const { player, audio } = setup()
    player.seek(1.5)
    player.switchSide()
    expect(audio.start).not.toHaveBeenCalled()
    const data = story()
    data.proposal.links = []
    const empty = setup(data)
    empty.player.switchSide()
    expect(empty.audio.start).not.toHaveBeenCalled()
    empty.player.toggle()
    expect(empty.latest().until).toBe(3.5)
  })

  it('selects by event when the second speaker reverses the order', () => {
    const data = story()
    data.proposal.links.unshift({
      me: { ids: [2, 3], text: 'We waved.', start: 2, end: 3.5 },
      parent: { ids: [0, 1], text: 'We waited.', start: 0, end: 1.5 },
    })
    const { player, latest } = setup(data)
    expect(player.links.map(link => link.parent.start)).toEqual([2, 0])
    player.seek(2.1)
    player.switchSide()
    expect(latest()).toMatchObject({ side: 'parent', from: 0, until: 1.5 })
    expect(player.view().caption).toBe('We waited.')
    player.switchSide()
    expect(player.view().caption).toBe('We waved.')
  })

  it('rejects an untimed link and refuses to play through an unresolved cut', () => {
    const data = story()
    data.takes.parent.words[2]!.end = null
    expect(setup(data).player.links).toHaveLength(0)
    data.takes.me.words[3]!.start = null
    expect(setup(data).player.stop).toBeNull()
    data.proposal.split.me = null
    const { player, audio } = setup(data)
    player.toggle()
    player.switchSide()
    expect(audio.start).not.toHaveBeenCalled()
  })

  it('hides crossing cues, stops at goodbye and keeps later audio unreachable', () => {
    const data = story()
    data.captions.me[1]!.end = 4.25
    data.captions.parent[1]!.start = 1.8
    const { player, latest } = setup(data)
    player.switchSide()
    expect(player.view().caption).toBeUndefined()
    player.seek(7)
    expect(player.view().side).toBe('me')
    player.toggle()
    expect(latest().until).toBe(3.5)
    player.seek(2.25)
    expect(player.view().caption).toBeUndefined()
    latest().ended()
    player.seek(5)
    expect(player.view()).toMatchObject({ atGoodbye: true, playing: false, position: 3.5 })
    expect(player.view().caption).toBeUndefined()
    player.toggle()
    expect(latest().from).toBe(0)
  })

  it('stops on a failed audio start and permits a fresh attempt', () => {
    const { player, latest, active } = setup()
    player.toggle()
    latest().failed()
    expect(active()).toBe(0)
    expect(player.view()).toMatchObject({ error: true, playing: false })
    player.toggle()
    expect(player.view()).toMatchObject({ error: false, playing: true })
  })
})

describe('shared moment shortcuts', () => {
  it('jumps to the first recording’s event and cancels stale visits', () => {
    const { player, latest, active } = setup()
    player.switchSide()
    const old = latest()
    player.jump(player.links[0]!)
    old.ended()
    expect(player.view()).toMatchObject({ side: 'me', position: 0, playing: true })
    expect(active()).toBe(1)
    player.backToGoodbye()
    expect(active()).toBe(0)
    expect(player.view().atGoodbye).toBe(true)
  })

  it('ignores unknown landmarks and never jumps out of an ending', () => {
    const { player } = setup()
    player.seek(2)
    player.jump(structuredClone(player.links[0]!))
    expect(player.view().position).toBe(2)
    player.backToGoodbye()
    player.follow('parent')
    player.jump(player.links[0]!)
    expect(player.view()).toMatchObject({ side: 'parent', position: 6 })
  })
})
