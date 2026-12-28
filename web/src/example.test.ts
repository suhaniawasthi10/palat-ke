import { afterEach, describe, expect, it, vi } from 'vitest'
import fixture from '../../shared/fixture.json'
import { loadRelease, parseRelease } from './example'
import { Playback } from './player/playback'

function manifest() {
  return {
    approvedForPublication: true,
    setting: 'Rainy day',
    people: 'Two test voices',
    otherSide: 'Their side',
    goodbye: 'At the station',
    question: 'Where did you walk next?',
    audio: { me: 'me.wav', parent: 'parent.mp3' },
    result: structuredClone(fixture.result),
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('preprocessed example', () => {
  it('attaches reviewed labels to their source words and rejects mismatched label counts', () => {
    const data = { ...manifest(), momentLabels: ['Bells'], narration: 'One narrator' }
    const release = parseRelease(data)!
    expect(release.momentNames.get(release.result.proposal.links[0]!.me.ids[0])).toBe('Bells')
    expect(parseRelease({ ...data, momentLabels: [] })).toBeNull()
    expect(parseRelease({ ...data, momentLabels: ['One', 'Two'] })).toBeNull()
  })

  it('requires explicit publication, exactly two named local files and a reviewed story', () => {
    const data = manifest()
    expect(parseRelease(data)?.result).toEqual(fixture.result)
    expect(parseRelease({ ...data, approvedForPublication: false })).toBeNull()
    expect(parseRelease({ ...data, audio: { ...data.audio, me: 'https://invalid.test/me.wav' } })).toBeNull()
    expect(parseRelease({ ...data, audio: { ...data.audio, me: 'parent.mp3' } })).toBeNull()
    expect(parseRelease({ ...data, result: null })).toBeNull()
    data.result.proposal.links = []
    expect(parseRelease(data)).toBeNull()
  })

  it('withholds captions crossing a boundary and stories without a grounded ending', () => {
    const data = manifest()
    data.result.captions.parent.at(-1)!.start = 5.4
    expect(parseRelease(data)).toBeNull()
    data.result.captions.parent.pop()
    expect(parseRelease(data)).toBeNull()
  })

  it('only uses the example question after hearing its complete phrase', () => {
    const release = parseRelease(manifest())!
    let now = 0
    const player = new Playback(release.result, {
      now: () => now, close() {}, start: () => ({ started: now, stop() {} }),
    }, vi.fn(), release.question)
    player.backToGoodbye()
    player.follow('parent')
    player.seek(6.8)
    player.seek(8)
    expect(player.view().question).not.toEqual(release.question)
    player.follow('parent')
    now += 2
    player.seek(8)
    expect(player.view().question).toEqual(release.question)
  })

  it('keeps earlier details out of the question after skipping ahead', () => {
    const data = manifest()
    data.result.captions.parent.at(-1)!.start = 6.5
    const release = parseRelease(data)!
    let now = 0
    const player = new Playback(release.result, {
      now: () => now, close() {}, start: () => ({ started: now, stop() {} }),
    }, vi.fn(), release.question)
    player.backToGoodbye()
    player.follow('parent')
    player.seek(6.5)
    now += 1.5
    player.seek(8)
    expect(player.view().question?.cue).toEqual(release.question.cue)
    expect(player.view().question?.text).not.toBe(release.question.text)
  })

  it('fetches only static assets and checks both decoded clocks', async () => {
    const get = vi.fn(async (path: string) => path.endsWith('json') ? Response.json(manifest())
      : new Response(new Uint8Array([path.endsWith('wav') ? 6 : 8])))
    vi.stubGlobal('fetch', get)
    vi.stubGlobal('OfflineAudioContext', class {
      async decodeAudioData(bytes: ArrayBuffer) { return { duration: new Uint8Array(bytes)[0] } }
    })
    const story = await loadRelease()
    expect(story?.buffers.parent.duration).toBe(8)
    expect(get.mock.calls.map(([path]) => path)).toEqual([
      './example/story.json', './example/me.wav', './example/parent.mp3',
    ])
    vi.stubGlobal('OfflineAudioContext', class { async decodeAudioData() { return { duration: 6 } } })
    expect(await loadRelease()).toBeNull()
  })

  it('fails closed when the manifest is missing, malformed or unapproved', async () => {
    const get = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('invalid')).mockResolvedValueOnce(Response.json({ approvedForPublication: false }))
    vi.stubGlobal('fetch', get)
    for (let i = 0; i < 3; i++) expect(await loadRelease()).toBeNull()
    expect(get).toHaveBeenCalledTimes(3)
  })
})
