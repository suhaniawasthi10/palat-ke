import type { Both, Cue, PairResult, Side, Span, TimedTake } from '../../../shared/types'
import type { AudioOutput, Running } from './audio'
import { followUp, heardPhrase, type Question } from './question'

type Link = Both<Span>
type Passage =
  | { kind: 'shared' }
  | { kind: 'visit', link: Link, bookmark: number, resume: boolean }
  | { kind: 'ending', side: Side, start: number, end: number, heardFrom: number, evidence?: Cue }
  | { kind: 'question', side: Side, question: Question }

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
  private passage: Passage = { kind: 'shared' }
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
    const passage = this.passage
    switch (passage.kind) {
      case 'shared': return { start: 0, end: this.stop ?? 0 }
      case 'visit': return passage.link.parent
      case 'ending': return { start: passage.start, end: passage.end }
      case 'question': return passage.question.cue ?? { start: 0, end: 0 }
    }
  }

  private get side(): Side {
    if (this.passage.kind === 'shared') return 'me'
    if (this.passage.kind === 'visit') return 'parent'
    return this.passage.side
  }

  canFollow(side: Side) {
    return splitTime(this.result, side) !== null
  }

  private position() {
    const elapsed = this.running ? this.audio.now() - this.running.started : 0
    return Math.min(this.offset + elapsed, this.bounds.end)
  }

  view() {
    const position = this.position()
    const { side, passage } = this
    const bounds = this.bounds
    const link = passage.kind === 'visit' ? passage.link
      : passage.kind === 'shared' ? this.links.find(({ me }) => me.start <= position && position < me.end)
      : undefined
    const cue = this.result.captions[side].find(c =>
      c.start >= bounds.start && c.end <= bounds.end && c.start <= position && position < c.end)
    return {
      side, position, bounds, link, kind: passage.kind,
      playing: this.running !== null,
      atGoodbye: passage.kind === 'shared' && position === this.stop,
      question: passage.kind === 'question' ? passage.question : null,
      times: {
        me: passage.kind === 'visit' ? passage.bookmark : side === 'me' ? position : this.stop ?? 0,
        parent: side === 'parent' ? position : link?.parent.start ?? this.parentPosition,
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

  private finish() {
    const passage = this.passage
    if (passage.kind === 'visit') return this.returnToBookmark()
    if (passage.kind === 'ending') {
      const { side, heardFrom, end } = passage
      const cue = heardPhrase(this.result.captions[side], heardFrom, end) ?? passage.evidence
      this.passage = { kind: 'question', side, question: followUp(side, cue) }
    }
    this.move(this.bounds.end, false)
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
        if (revision === this.revision) this.finish()
      }
      const failed = () => {
        if (revision !== this.revision) return
        this.silence()
        this.error = true
        this.changed()
      }
      try {
        this.running = this.audio.start(this.side, position, this.bounds.end, ended, failed)
      } catch {
        failed()
        return
      }
    }
    this.changed()
  }

  pause() {
    if (this.running) this.move(this.position(), false)
  }

  toggle() {
    if (this.stop === null || this.passage.kind === 'question') return
    const position = this.position()
    if (position >= this.bounds.end) {
      if (this.passage.kind !== 'shared') this.finish()
      else this.move(0, true)
    } else {
      this.move(position, !this.running)
    }
  }

  seek(position: number) {
    if (!Number.isFinite(position) || this.stop === null || this.passage.kind === 'question') return
    const { start, end } = this.bounds
    const next = Math.max(start, Math.min(end, position))
    const passage = this.passage
    if (passage.kind === 'ending') {
      // A seek breaks continuous listening. Only remember fully played cues.
      const heard = heardPhrase(this.result.captions[passage.side], passage.heardFrom, this.position())
      if (heard) passage.evidence = heard
      passage.heardFrom = next
    }
    if (next === end && passage.kind !== 'shared') return this.finish()
    this.move(next, !!this.running)
  }

  switchSide() {
    if (this.passage.kind === 'visit') return this.returnToBookmark()
    const { link, position, playing } = this.view()
    if (!link) return
    this.passage = { kind: 'visit', link, bookmark: position, resume: playing }
    this.move(link.parent.start, true)
  }

  private returnToBookmark() {
    const visit = this.passage
    if (visit.kind !== 'visit') return
    this.parentPosition = this.position()
    this.passage = { kind: 'shared' }
    this.move(visit.bookmark, visit.resume && !!this.running)
  }

  follow(side: Side) {
    if (!this.view().atGoodbye && this.passage.kind !== 'question') return
    const cut = this.result.proposal.split[side]
    if (!cut || !this.canFollow(side)) return
    const start = cut.resumeSeconds
    const end = this.result.takes[side].duration
    this.passage = { kind: 'ending', side, start, end, heardFrom: start }
    this.move(start, true)
  }

  backToGoodbye() {
    if (this.stop === null || (this.passage.kind !== 'ending' && this.passage.kind !== 'question')) return
    this.passage = { kind: 'shared' }
    this.move(this.stop, false)
  }

  replayPhrase() {
    if (this.passage.kind !== 'question' || !this.passage.question.cue) return
    this.move(this.bounds.start, !this.running)
  }

  dispose() {
    this.silence()
    this.audio.close()
  }
}
