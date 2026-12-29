import type { EvidencePassage } from '../../../shared/ask'
import type { AudioOutput, Running } from '../player/audio'

// One audio source owns the clock. Only its natural end can advance the queue.
export class Excerpts {
  private running: Running | null = null
  private revision = 0
  private index = -1
  private offset = 0
  private sequence = false
  private failed = false

  constructor(
    private readonly passages: EvidencePassage[],
    private readonly audio: AudioOutput,
    private readonly changed: () => void,
  ) {}

  view() {
    const clip = this.passages[this.index]
    const elapsed = this.running ? this.audio.now() - this.running.started : 0
    const time = clip ? Math.min(clip.endSeconds, this.offset + elapsed) : 0
    return { index: this.index, time, sequence: this.sequence, playing: !!this.running, failed: this.failed }
  }

  private silence() {
    this.revision++
    this.running?.stop()
    this.running = null
  }

  private play(index: number, from: number, sequence: boolean) {
    const clip = this.passages[index]!
    this.silence()
    this.index = index
    this.offset = from
    this.sequence = sequence
    this.failed = false
    const revision = this.revision
    const ended = () => {
      if (revision !== this.revision) return
      const next = this.passages[index + 1]
      if (sequence && next) this.play(index + 1, next.startSeconds, true)
      else this.stop()
    }
    const failed = () => {
      if (revision !== this.revision) return
      this.failed = true
      this.stop()
    }
    try {
      this.running = this.audio.start(clip.speaker, from, clip.endSeconds, ended, failed)
      this.changed()
    } catch {
      failed()
    }
  }

  toggle(index: number) {
    const clip = this.passages[index]
    if (!clip) return
    if (this.index === index && this.running) return this.pause()
    const resume = this.index === index && this.offset < clip.endSeconds
    this.play(index, resume ? this.offset : clip.startSeconds, resume && this.sequence)
  }

  listenAll() {
    const first = this.passages[0]
    if (first) this.play(0, first.startSeconds, true)
  }

  pause() {
    if (!this.running) return
    this.offset = this.view().time
    this.silence()
    this.changed()
  }

  stop() {
    this.silence()
    this.index = -1
    this.sequence = false
    this.changed()
  }

  dispose() {
    this.silence()
    this.audio.close()
  }
}
