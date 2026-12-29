import type { Both, Cue, PairResult, Side, Span } from '../../../shared/types'
import type { AskScope } from '../../../shared/ask'
import { validCut, validLinks } from './review'
import type { AudioOutput, Running } from './audio'
import { followUp, heardPhrase, type Question } from './question'

type Link = Both<Span>
type Passage =
  | { kind: 'shared' }
  | { kind: 'visit', link: Link, bookmark: number, resume: boolean }
  | { kind: 'ending', side: Side, start: number, end: number, heardFrom: number, evidence?: Cue }
  | { kind: 'question', side: Side, question: Question }

export class Playback {
  readonly links: Link[]
  readonly stop: number | null
  private passage: Passage = { kind: 'shared' }
  private running: Running | null = null
  private offset = 0
  private parentPosition = 0
  private error = false
  private revision = 0
  private readonly completed = new Set<Side>()

  constructor(
    private readonly result: PairResult,
    private readonly audio: AudioOutput,
    private readonly changed: () => void,
    private readonly exampleQuestion?: Question,
  ) {
    this.stop = validCut(result.takes.me, result.proposal.split.me)?.stopSeconds ?? null
    this.links = validLinks(result)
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
    return validCut(this.result.takes[side], this.result.proposal.split[side]) !== null
  }

  // A saved prediction (or Skip) starts Turn back. Only hearing it unlocks search.
  // Keep this state on the player so a new story or edited cut starts locked.
  memoryScope(blindSpotResolved: boolean): AskScope | null {
    if (!blindSpotResolved || this.passage.kind !== 'question' || !this.completed.has('parent')) return null
    return this.completed.has('me') ? 'both_endings' : 'parent_ending'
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

  private finish(heardUntil?: number) {
    const passage = this.passage
    if (passage.kind === 'visit') return this.returnToBookmark()
    if (passage.kind === 'ending') {
      const { side, heardFrom, end } = passage
      const cue = heardPhrase(this.result.captions[side], heardFrom, heardUntil ?? end) ?? passage.evidence
      // The released question belongs only to its specific, fully heard phrase.
      const prompt = this.exampleQuestion
      // The authored prompt may reference details earlier in the ending.
      const fullPath = heardFrom === passage.start
      // Seeking the slider to the end also opens the question screen.
      // It supplies heardUntil and must never count as an audio completion.
      if (fullPath && heardUntil === undefined) this.completed.add(side)
      const question = fullPath && side === 'parent' && cue && prompt?.cue === cue ? prompt : followUp(side, cue)
      this.passage = { kind: 'question', side, question }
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
      if (next === end) return this.finish(this.position())
      // A seek breaks continuous listening. Only remember fully played cues.
      const heard = heardPhrase(this.result.captions[passage.side], passage.heardFrom, this.position())
      if (heard) passage.evidence = heard
      passage.heardFrom = next
    }
    if (next === end && passage.kind !== 'shared') return this.finish()
    this.move(next, !!this.running)
  }

  jump(link: Link) {
    if (!this.links.includes(link) || (this.passage.kind !== 'shared' && this.passage.kind !== 'visit')) return
    this.passage = { kind: 'shared' }
    this.move(link.me.start, !!this.running)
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
    if (this.stop === null) return
    this.passage = { kind: 'shared' }
    this.move(this.stop, false)
  }

  replayPhrase() {
    if (this.passage.kind !== 'question' || !this.passage.question.cue) return
    this.move(this.bounds.start, !this.running)
  }

  dispose() {
    this.silence()
    this.completed.clear()
    this.audio.close()
  }
}
