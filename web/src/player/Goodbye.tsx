import { useRef, useState } from 'react'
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
  hidden: boolean
  heardBoth: boolean
  showHint: boolean
  onAsk?: (button: HTMLButtonElement) => void
  onCompare?: (button: HTMLButtonElement) => void
}

export function CallQuestion({
  player, side, question, playing, error, onChoose, hidden, heardBoth, showHint, onAsk, onCompare,
}: QuestionProps) {
  const [expanded, setExpanded] = useState(false)
  const options = useRef<HTMLButtonElement>(null)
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

  const otherPath = player.canFollow(other) && (
    <button className={'quiet other ' + other} onClick={() => onChoose(other)}>
      {paths[other]} <span aria-hidden="true">→</span>
    </button>
  )
  const replayPath = <button className="quiet" onClick={() => player.follow(side)}>Replay this path</button>
  const interrupted = showHint && side === 'parent'

  return (
    <section className={'after reflection ' + side} aria-labelledby="question" hidden={hidden}>
      <div className="prompt">
        <p className="eyebrow">For your next call</p>
        {quote && (
          <button className="quote-replay" aria-label={playing ? 'Stop replay' : 'Replay phrase'}
            aria-describedby="closing-quote" onClick={() => player.replayPhrase()}>
            <span aria-hidden="true">
              <svg viewBox="0 0 16 16">
                <path d={playing ? 'M2 2H14V14H2Z' : 'M4 1L15 8L4 15Z'} />
              </svg>
            </span>
            <i id="closing-quote">{quote}</i>
          </button>
        )}
        <h2 id="question" ref={focusHeading} tabIndex={-1}>{question.text}</h2>
        <div className="question-actions">
          <button className="copy" onClick={copyQuestion} aria-live="polite">
            {copy === 'copied' ? 'Copied ✓' : 'Copy question'}
          </button>
          {onAsk && (
            <button className="quiet ask-entry" onClick={event => onAsk(event.currentTarget)}>
              Ask the memory <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
        {copy === 'manual' && <p role="status">Select the question above to copy it manually.</p>}
        {error && <p role="alert">Couldn’t replay the phrase. Please try again.</p>}
      </div>
      <nav className="story-nav" aria-label="Story navigation" onKeyDown={event => {
        if (event.key === 'Escape' && expanded) {
          setExpanded(false)
          options.current?.focus()
        }
      }}>
        {showHint && <p className="memory-hint">{interrupted
          ? 'Replay this path in full to unlock Ask the memory.'
          : 'Choose “Turn back” and hear the full ending to unlock Ask the memory.'}</p>}
        <div className="path-actions">
          <button ref={options} className="quiet" aria-controls="story-options" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            Story options <span aria-hidden="true">{expanded ? '−' : '+'}</span>
          </button>
          {onCompare && (
            <button className="quiet" onClick={event => onCompare(event.currentTarget)}>View comparison</button>
          )}
          {interrupted ? replayPath : !heardBoth && otherPath}
        </div>
        <div className="path-actions" id="story-options" hidden={!expanded}>
          {!interrupted && replayPath}
          <button className="quiet" onClick={() => player.backToGoodbye()}>Back to goodbye</button>
          {(heardBoth || interrupted) && otherPath}
        </div>
      </nav>
    </section>
  )
}
