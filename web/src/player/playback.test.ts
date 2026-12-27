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
