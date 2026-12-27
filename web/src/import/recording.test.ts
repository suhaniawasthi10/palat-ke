import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectRecording, playbackError } from './recording'

function recording(text = 'audio') {
  return new File([text], 'memo.m4a', { type: 'audio/mp4' })
}

afterEach(() => vi.unstubAllGlobals())

describe('recording validation', () => {
  it('rejects empty, oversized and non-audio input', async () => {
    expect((await inspectRecording(recording(''))).error).toMatch(/empty/)
    const big = recording()
    Object.defineProperty(big, 'size', { value: 64 * 1024 * 1024 })
    expect((await inspectRecording(big)).error).toMatch(/64 MB/)
    expect((await inspectRecording(new File(['text'], 'notes.txt'))).error).toMatch(/audio file/)
  })

  it('rejects copies with different filenames', async () => {
    const copy = new File(['audio'], 'copy.wav', { type: 'audio/wav' })
    expect((await inspectRecording(recording(), copy)).error).toMatch(/separate take/)
  })

  it.each([0.4, 1, 60, 120, 121, Infinity])('checks decoded duration of %s seconds', async duration => {
    vi.stubGlobal('OfflineAudioContext', class {
      async decodeAudioData() { return { duration } }
    })
    const result = await inspectRecording(recording(), recording('other'))
    if (duration >= 1 && duration <= 120) expect(result).toEqual({ duration })
    else expect(result.error).toMatch(/2 minutes/)
  })

  it('handles a decoder rejection without exposing the error body', async () => {
    vi.stubGlobal('OfflineAudioContext', class {
      async decodeAudioData() { throw new Error('private data') }
    })
    expect(await inspectRecording(recording())).toEqual({ error: playbackError })
  })
})
