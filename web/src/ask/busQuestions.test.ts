import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadRelease, parseRelease } from '../example'
import { Playback } from '../player/playback'
import { applyReview, choices, initialReview } from '../player/review'
import { prepareBusQuestions, reviewedQuestion } from './busQuestions'

const directory = new URL('../../public/example/', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('story.json', directory), 'utf8'))
const release = parseRelease(manifest)!
const source = release.result
const questions = prepareBusQuestions(source)
const full = questions(source, 'both_endings')!
const items = full.pages.flat()
const item = (id: string) => items.find(entry => entry.id === id)!

// Read the actual mono PCM samples for this release. Vitest has no browser decoder.
function pcm(bytes: ArrayBuffer) {
  const wav = Buffer.from(bytes)
  const chunk = wav.indexOf('data', 36)
  expect(chunk).toBeGreaterThan(0)
  expect(wav.readUInt16LE(20)).toBe(1)
  expect(wav.readUInt16LE(22)).toBe(1)
  expect(wav.readUInt16LE(34)).toBe(16)
  const rate = wav.readUInt32LE(24)
  const samples = new Int16Array(bytes, chunk + 8, wav.readUInt32LE(chunk + 4) / 2)
  return { samples, rate, duration: samples.length / rate }
}

afterEach(() => vi.unstubAllGlobals())

describe('preprocessed questions for the 11:30 bus', () => {
  it('matches only whole reviewed questions within the active listening scope', () => {
    const first = questions(source, 'parent_ending')
    const why = reviewedQuestion(first, 'why did papa keep waving')
    expect(why?.result).toMatchObject({ status: 'unanswered', coverage: 'none',
      passages: [{ speaker: 'parent', role: 'context', wordIds: [61, 88] }] })
    const petrol = reviewedQuestion(first, ' petrol ke liye kab ruke the? ')
    expect(petrol?.result).toMatchObject({ status: 'answered', coverage: 'both',
      passages: [{ wordIds: [7, 19] }, { wordIds: [24, 35] }] })
    expect(reviewedQuestion(first, 'Did she look outside after boarding?')).toBeUndefined()
    expect(reviewedQuestion(first, 'Why did Papa keep waving and where?')).toBeUndefined()
    expect(reviewedQuestion(undefined, 'why did papa keep waving')).toBeUndefined()
  })
  it('loads the approved story with only three static requests and no processing service', async () => {
    const fetchAsset = vi.fn(async (path: string) => {
      const name = path.split('/').at(-1)!
      return new Response(new Uint8Array(readFileSync(new URL(name, directory))))
    })
    vi.stubGlobal('fetch', fetchAsset)
    vi.stubGlobal('OfflineAudioContext', class { async decodeAudioData(bytes: ArrayBuffer) { return pcm(bytes) } })
    const example = (await loadRelease())!
    expect(example.exampleQuestions!(example.result, 'both_endings')).toEqual(full)
    expect(fetchAsset.mock.calls.map(([path]) => path)).toEqual([
      './example/story.json', './example/me.wav', './example/parent.wav',
    ])
    expect(full.label).toBe('Preprocessed example · Try a question')
    expect(full.pages.map(page => page.length)).toEqual([3, 3, 2])
    expect(new Set(items.map(entry => entry.id)).size).toBe(8)
    expect(item('food').question).toMatch(/क्या खाया/)
    expect(item('petrol').question).toContain('kab ruke')
  })

  it('keeps both accounts on their own clocks even when their memories differ', () => {
    const jacket = item('jacket').result
    expect(jacket.coverage).toBe('both')
    expect(jacket.passages.map(p => [p.speaker, p.startSeconds, p.endSeconds])).toEqual([
      ['me', 17.9, 23.629], ['parent', 1.444, 6.082],
    ])
    const petrol = item('petrol').result.passages
    expect(petrol[0]!.captions[0]!.en).toMatch(/Halfway/)
    expect(petrol[1]!.captions[0]!.en).toMatch(/as soon as we left/)
    for (const p of item('food').result.passages) expect(p.transcript).toContain('मैगी')
  })

  it('distinguishes an action, an unexplained reason and an entirely absent detail', () => {
    expect(item('after').result).toMatchObject({ status: 'answered', coverage: 'parent' })
    expect(item('after').result.passages[0]!.captions.at(-1)!.en).toContain('flyover')
    expect(item('flyover').result).toMatchObject({ status: 'partial', coverage: 'parent', followUpTarget: 'parent' })
    expect(item('waving').result).toMatchObject({
      status: 'unanswered', coverage: 'none', passages: [{ role: 'context', speaker: 'parent' }],
    })
    expect(item('colour').result).toMatchObject({ status: 'unanswered', coverage: 'none', passages: [] })
    expect(item('outside').result).toMatchObject({ status: 'answered', coverage: 'me' })
  })

  it('every reviewed clip has audible samples and intact captions on its original file', () => {
    const decode = (file: string) => pcm(new Uint8Array(readFileSync(new URL(file, directory))).buffer)
    const audio = { me: decode(release.audio.me), parent: decode(release.audio.parent) }
    for (const { result } of items) {
      for (const p of result.passages) {
        const { samples, rate, duration } = audio[p.speaker]
        expect(p.endSeconds).toBeLessThanOrEqual(duration)
        const clip = samples.subarray(Math.round(p.startSeconds * rate), Math.round(p.endSeconds * rate))
        expect(clip.some(sample => Math.abs(sample) > 500)).toBe(true)
        expect(p.captions[0]!.start).toBe(p.startSeconds)
        expect(p.captions.at(-1)!.end).toBe(p.endSeconds)
        expect(p.endSeconds - p.startSeconds).toBeGreaterThanOrEqual(3)
        expect(p.endSeconds - p.startSeconds).toBeLessThanOrEqual(15)
      }
    }
  })

  it('gates suggestions and evidence together on real player completion', () => {
    let finish = () => {}
    const player = new Playback(source, {
      now: () => 0, close() {},
      start: (_side, _from, _to, ended) => {
        finish = ended
        return { started: 0, stop() {} }
      },
    }, vi.fn())
    const available = () => questions(source, player.memoryScope(true))
    player.backToGoodbye()
    player.follow('parent')
    expect(available()).toBeNull()
    finish()
    expect(questions(source, player.memoryScope(false))).toBeNull()
    const first = available()!.pages.flat()
    expect(first).toHaveLength(7)
    expect(first.some(entry => entry.id === 'outside')).toBe(false)
    expect(JSON.stringify(first)).not.toContain('earphones')
    player.follow('me')
    expect(available()).toBeNull()
    finish()
    expect(available()).toEqual(full)
    player.dispose()
  })

  it('rejects another source and hides the whole suggestion if a review splits one passage', () => {
    expect(questions(structuredClone(source), 'both_endings')).toBeNull()
    const review = initialReview(source)
    review.split.me = choices(source.takes.me, review.split.me).find(cut => cut.lastShared.id === 54)!
    const edited = applyReview(source, review)
    const visible = questions(edited, 'both_endings')!.pages.flat().map(entry => entry.id)
    expect(visible).not.toContain('jacket')
    expect(visible).toContain('petrol')
  })
})
