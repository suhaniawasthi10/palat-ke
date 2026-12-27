import type { Both, Side } from '../../../shared/types'

export type Running = { started: number, stop: () => void }

export interface AudioOutput {
  now(): number
  start(side: Side, from: number, until: number, ended: () => void, failed: () => void): Running
  close(): void
}

// Create the context only in response to a user gesture, including on mobile Safari.
export function browserAudio(buffers: Both<AudioBuffer>): AudioOutput {
  let context: AudioContext | undefined
  return {
    now: () => context?.currentTime ?? 0,
    start(side, from, until, ended, failed) {
      const audio = context ??= new AudioContext()
      const buffer = buffers[side]
      if (from >= buffer.duration || until > buffer.duration + 0.05) throw new Error('Audio is shorter than the requested excerpt')

      const source = audio.createBufferSource()
      source.buffer = buffer
      source.connect(audio.destination)
      source.onended = ended
      // The audio thread enforces this limit even in a background tab.
      const started = audio.currentTime
      source.start(started, from, Math.min(until, buffer.duration) - from)
      if (audio.state !== 'running') void audio.resume().catch(failed)

      return {
        started,
        stop() {
          source.onended = null
          source.stop()
          source.disconnect()
        },
      }
    },
    close() {
      void context?.close()
      context = undefined
    },
  }
}
