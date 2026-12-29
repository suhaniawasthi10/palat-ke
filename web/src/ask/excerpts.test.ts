import { describe, expect, it, vi } from 'vitest'
import type { EvidencePassage } from '../../../shared/ask'
import type { AudioOutput } from '../player/audio'
import { Excerpts } from './excerpts'

const clips: EvidencePassage[] = [
  { speaker: 'me', wordIds: [45, 62], role: 'answer', transcript: 'A', captions: [], startSeconds: 17.9, endSeconds: 23.629 },
  { speaker: 'parent', wordIds: [0, 12], role: 'answer', transcript: 'B', captions: [], startSeconds: 1.444, endSeconds: 6.082 },
]

function setup() {
  let now = 0
  const start = vi.fn<AudioOutput['start']>(() => ({ started: now, stop: vi.fn() }))
  const close = vi.fn()
  const player = new Excerpts(clips, { now: () => now, start, close }, vi.fn())
  return { player, start, close, advance: (seconds: number) => { now += seconds } }
}

describe('memory excerpts', () => {
  it('uses original clocks, advances only after a natural end and allows replay', () => {
    const { player, start } = setup()
    player.listenAll()
    expect(start.mock.calls[0]?.slice(0, 3)).toEqual(['me', 17.9, 23.629])
    start.mock.calls[0]![3]()
    expect(start.mock.calls[1]?.slice(0, 3)).toEqual(['parent', 1.444, 6.082])
    start.mock.calls[1]![3]()
    expect(player.view()).toMatchObject({ index: -1, playing: false, sequence: false })
    player.toggle(1)
    expect(start.mock.calls[2]?.slice(0, 3)).toEqual(['parent', 1.444, 6.082])
  })

  it('pauses without drift and resumes the sequence, ignoring stale callbacks', () => {
    const { player, start, advance } = setup()
    player.listenAll()
    advance(2)
    player.toggle(0)
    advance(4)
    expect(player.view()).toMatchObject({ time: 19.9, playing: false })
    player.toggle(0)
    expect(start.mock.calls[1]?.slice(0, 3)).toEqual(['me', 19.9, 23.629])
    start.mock.calls[0]![3]()
    start.mock.calls[0]![4]()
    expect(player.view()).toMatchObject({ index: 0, failed: false, sequence: true })
    start.mock.calls[1]![3]()
    expect(player.view().index).toBe(1)
  })

  it('switching sides stops the old source and cancels the sequence', () => {
    const { player, start } = setup()
    player.listenAll()
    player.toggle(1)
    expect(start.mock.results[0]?.value.stop).toHaveBeenCalledOnce()
    expect(player.view()).toMatchObject({ index: 1, sequence: false })
    player.stop()
    start.mock.calls[0]![3]()
    expect(start).toHaveBeenCalledTimes(2)
    expect(player.view().playing).toBe(false)
  })

  it('does not advance after leaving the screen', () => {
    const { player, start, close } = setup()
    player.listenAll()
    player.dispose()
    start.mock.calls[0]![3]()
    expect(start).toHaveBeenCalledOnce()
    expect(start.mock.results[0]?.value.stop).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  })

  it('stops on audio errors and supports a fresh attempt', () => {
    const { player, start } = setup()
    start.mockImplementationOnce(() => { throw new Error('decode') })
    player.listenAll()
    expect(player.view()).toMatchObject({ failed: true, playing: false })
    player.listenAll()
    start.mock.calls[1]![4]()
    expect(player.view()).toMatchObject({ failed: true, playing: false })
    player.toggle(0)
    expect(player.view()).toMatchObject({ failed: false, playing: true })
  })
})
