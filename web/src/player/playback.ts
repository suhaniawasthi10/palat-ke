import type { Both, PairResult, Side, Span, TimedTake } from '../../../shared/types'
import type { AudioOutput, Running } from './audio'

type Link = Both<Span>
type Visit = { link: Link, bookmark: number, resume: boolean }

function anchor(take: TimedTake, id: number) {
  const word = take.words[id]
  if (!word || word.id !== id || word.usable === false || word.start === null || word.end === null ||
      word.end <= word.start || word.end > take.duration + 0.001) return null
  return word
}

function splitTime(result: PairResult, side: Side) {
  const cut = result.proposal.split[side]
  const take = result.takes[side]
  if (!cut || cut.lastShared.id >= cut.firstAfter.id || cut.resumeSeconds < cut.stopSeconds ||
      anchor(take, cut.lastShared.id)?.end !== cut.stopSeconds ||
      anchor(take, cut.firstAfter.id)?.start !== cut.resumeSeconds) return null
  return cut.stopSeconds
}

function validSpan(result: PairResult, side: Side, span: Span) {
  const stop = splitTime(result, side)
  if (stop === null || span.start < 0 || span.start >= span.end || span.end > stop) return false
  const [first, last] = span.ids
  const take = result.takes[side]
  return first <= last && anchor(take, first)?.start === span.start && anchor(take, last)?.end === span.end
}

export class Playback {
  readonly links: Link[]
  readonly stop: number | null
  private visit: Visit | null = null
  private running: Running | null = null
  private offset = 0
  private parentPosition = 0
  private error = false
  private revision = 0

  constructor(
    private readonly result: PairResult,
    private readonly audio: AudioOutput,
    private readonly changed: () => void,
  ) {
    this.stop = splitTime(result, 'me')
    this.links = result.proposal.links
      .filter(link => validSpan(result, 'me', link.me) && validSpan(result, 'parent', link.parent))
      .sort((a, b) => a.me.start - b.me.start)
  }

  private get bounds() {
    return this.visit?.link.parent ?? { start: 0, end: this.stop ?? 0 }
  }

  private position() {
    const elapsed = this.running ? this.audio.now() - this.running.started : 0
    return Math.min(this.offset + elapsed, this.bounds.end)
  }

  view() {
    const position = this.position()
    const side: Side = this.visit ? 'parent' : 'me'
    const bounds = this.bounds
    const link = this.visit?.link ?? this.links.find(({ me }) => me.start <= position && position < me.end)
    const cue = this.result.captions[side].find(c =>
      c.start >= bounds.start && c.end <= bounds.end && c.start <= position && position < c.end)
    return {
      side, position, bounds, link,
      playing: this.running !== null,
      atGoodbye: !this.visit && position === this.stop,
      times: {
        me: this.visit?.bookmark ?? position,
        parent: this.visit ? position : link?.parent.start ?? this.parentPosition,
      },
      caption: cue?.en,
      error: this.error,
    }
  }

  private silence() {
    this.revision++
    this.running?.stop()
    this.running = null
  }

  // Replace the previous source synchronously. Already queued callbacks from that
  // source must never advance a newer visit, seek or session.
  private move(position: number, play: boolean) {
    this.silence()
    this.offset = position
    this.error = false
    if (play && position < this.bounds.end) {
      const revision = this.revision
      const ended = () => {
        if (revision !== this.revision) return
        if (this.visit) this.returnToBookmark()
        else this.move(this.bounds.end, false)
      }
      const failed = () => {
        if (revision !== this.revision) return
        this.silence()
        this.error = true
        this.changed()
      }
      try {
        const side = this.visit ? 'parent' : 'me'
        this.running = this.audio.start(side, position, this.bounds.end, ended, failed)
      } catch {
        failed()
        return
      }
    }
    this.changed()
  }

  toggle() {
    if (this.stop === null) return
    const position = this.position()
    if (position >= this.bounds.end) {
      if (this.visit) this.returnToBookmark()
      else this.move(0, true)
    } else {
      this.move(position, !this.running)
    }
  }

  seek(position: number) {
    if (!Number.isFinite(position) || this.stop === null) return
    const { start, end } = this.bounds
    if (this.visit && position >= end) {
      this.returnToBookmark()
      return
    }
    this.move(Math.max(start, Math.min(end, position)), !!this.running)
  }

  switchSide() {
    if (this.visit) {
      this.returnToBookmark()
      return
    }
    const { link, position, playing } = this.view()
    if (!link) return
    this.visit = { link, bookmark: position, resume: playing }
    this.move(link.parent.start, true)
  }

  private returnToBookmark() {
    const visit = this.visit
    if (!visit) return
    this.parentPosition = this.position()
    this.visit = null
    this.move(visit.bookmark, visit.resume && !!this.running)
  }

  dispose() {
    this.silence()
    this.audio.close()
  }
}
