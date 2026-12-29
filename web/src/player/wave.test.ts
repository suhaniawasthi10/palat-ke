import { describe, expect, it } from 'vitest'
import { crossing, peaks, shouldSwitch } from './wave'

function audio(...tracks: number[][]) {
  return {
    length: tracks[0]!.length, numberOfChannels: tracks.length, sampleRate: 4,
    getChannelData: (index: number) => new Float32Array(tracks[index]!),
  } as AudioBuffer
}

describe('two independent waveforms', () => {
  it('measures absolute peaks across channels and excludes everything after the cut', () => {
    const input = audio([0, -.5, 0, .25, 1, 0], [0, 0, -.125, 0, 0, 1])
    expect([...peaks(input, 1, 4)]).toEqual([0, 1, .25, .5])
    expect([...peaks(input, 1, 2)]).toEqual([1, .5])
    expect([...peaks(input, 1.5, 3)]).toEqual([.5, .25, 1])
  })

  it('leaves silence flat at any width', () => {
    expect([...peaks(audio([0, 0]), .5, 3)]).toEqual([0, 0, 0])
  })

  it('excludes audio on both sides of an evidence excerpt', () => {
    expect([...peaks(audio([1, 1, .25, -.5, 1]), 1, 2, .5)]).toEqual([.5, 1])
  })

  it('aligns the two paths at the divider as it moves', () => {
    for (const fraction of [.2, .37, .63, .8]) {
      expect(crossing('me', fraction, fraction)).toBe(50)
      expect(crossing('parent', fraction, fraction)).toBe(50)
      expect(crossing('me', 0, fraction)).toBeLessThan(crossing('parent', 0, fraction))
    }
  })

  it('distinguishes deliberate horizontal switches from vertical movement and jitter', () => {
    expect(shouldSwitch('me', -90, 8)).toBe(true)
    expect(shouldSwitch('parent', 45, 6)).toBe(true)
    expect(shouldSwitch('me', 40, 5)).toBe(false)
    expect(shouldSwitch('parent', 2, 1)).toBe(false)
    expect(shouldSwitch('parent', 30, 60)).toBe(false)
  })
})
