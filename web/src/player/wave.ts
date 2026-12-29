import type { Side } from '../../../shared/types'

// Only sample the requested interval on this recording's clock.
export function peaks(buffer: AudioBuffer, until: number, count: number, from = 0) {
  const bins = new Float32Array(count)
  const start = Math.ceil(from * buffer.sampleRate)
  const length = Math.min(buffer.length, Math.floor(until * buffer.sampleRate)) - start
  let max = 0
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel)
    for (let column = 0; column < count; column++) {
      let peak = bins[column]!
      const end = start + Math.floor((column + 1) * length / count)
      for (let i = start + Math.floor(column * length / count); i < end; i++) {
        peak = Math.max(peak, Math.abs(samples[i]!))
      }
      bins[column] = peak
      max = Math.max(max, peak)
    }
  }
  if (max > 0) for (let i = 0; i < count; i++) bins[i] = bins[i]! / max
  return bins
}

export function crossing(side: Side, x: number, divider: number) {
  return 50 + (side === 'me' ? 20 : -20) * Math.tanh((x - divider) * 9)
}

export function shouldSwitch(side: Side, dx: number, dy: number) {
  const travel = side === 'me' ? -dx : dx
  return travel >= 24 && travel > Math.abs(dy)
}
