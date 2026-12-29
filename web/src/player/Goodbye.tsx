import { useState, type ReactNode } from 'react'
import type { Side } from '../../../shared/types'
import type { Playback } from './playback'
import type { Question } from './question'

const paths = { me: 'Keep going', parent: 'Turn back' }

// Move keyboard focus with the scene when the previous control disappears.
function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus()
}

export function Goodbye({ player, otherSide, label, onChoose }: {
  player: Playback
  otherSide: string
  label: string
  onChoose: (side: Side) => void
}) {
  return (
    <section className="after fork" aria-labelledby="goodbye">
      <div className="fork-center">
        <p className="fork-label">{label}</p>
        <h2 id="goodbye" ref={focusHeading} tabIndex={-1}>
          This is where you<br />said <i>goodbye.</i>
        </h2>
        <div className="paths">
          <svg viewBox="0 0 320 126" fill="none" aria-hidden="true">
            <path stroke="var(--orange)" d="M160 6 C160 92 6 29 6 122" />
            <path stroke="var(--blue)" d="M160 6 C160 92 314 29 314 122" />
            <circle cx="160" cy="6" r="5" fill="var(--paper)" />
          </svg>
          {(['me', 'parent'] as const).map(side => (
            <button key={side} className={side} onClick={() => onChoose(side)}
              disabled={!player.canFollow(side)}>
              <span>{paths[side]}</span>
              <small>{player.canFollow(side)
                ? side === 'me' ? 'Follow your journey →' : '↶ ' + (otherSide === 'Their side' ? 'Follow their journey' : 'Hear ' + otherSide)
                : 'Goodbye needs review'}</small>
            </button>
          ))}
        </div>
      </div>
      <button className="quiet" onClick={() => player.toggle()}>
        <span aria-hidden="true">↺</span> Replay the goodbye
      </button>
    </section>
  )
}

type QuestionProps = {
  player: Playback
  side: Side
  question: Question
  playing: boolean
  error: boolean
  onChoose: (side: Side) => void
  threads?: ReactNode
  hidden?: boolean
  memoryAction?: ReactNode
}

export function CallQuestion({ player, side, question, playing, error, onChoose, threads, hidden, memoryAction }: QuestionProps) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle')
  const other = side === 'me' ? 'parent' : 'me'
  const quote = question.cue && '“' + question.cue.en.trim() + '”'

  async function copyQuestion() {
    try {
      await navigator.clipboard.writeText(quote ? quote + '\n' + question.text : question.text)
      setCopy('copied')
    } catch {
      setCopy('manual')
    }
  }

  return (
    <section className={'after reflection ' + side} aria-labelledby="question" hidden={hidden}>
      <div className="prompt">
        <p className="eyebrow">For your next call</p>
        <h2 id="question" ref={focusHeading} tabIndex={-1}>
          {quote && <i>{quote}</i>}{question.text}
        </h2>
        <div className="question-actions">
          {question.cue && (
            <button className="quiet" onClick={() => player.replayPhrase()}>
              <span aria-hidden="true">{playing ? '■' : '▶'}</span>
              {playing ? 'Stop replay' : 'Replay phrase'}
            </button>
          )}
          <button className="copy" onClick={copyQuestion} aria-live="polite">
            {copy === 'copied' ? 'Copied ✓' : 'Copy question'}
          </button>
          {memoryAction}
        </div>
        {copy === 'manual' && <p role="status">Select the question above to copy it manually.</p>}
        {error && <p role="alert">Couldn’t replay the phrase. Please try again.</p>}
        {threads}
      </div>
      <div className="path-actions">
        <button className="quiet" onClick={() => player.follow(side)}>Replay this path</button>
        <button className="quiet" onClick={() => player.backToGoodbye()}>Back to goodbye</button>
        {player.canFollow(other) && (
          <button className={'other ' + other} onClick={() => onChoose(other)}>{paths[other]} →</button>
        )}
      </div>
    </section>
  )
}
