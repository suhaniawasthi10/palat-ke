import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { Both, PairResult, Side } from '../../../shared/types'
import type { ExampleQuestions } from '../ask/exampleQuestions'
import { exampleSearch, sameSearchCuts, type MemorySearch } from '../ask/search'
import { AskMemory } from '../ask/AskMemory'
import { browserAudio } from './audio'
import { CallQuestion, Goodbye } from './Goodbye'
import { GuessScreen, RevealScreen } from './BlindSpot'
import { blindSpotComparison, needsGuess, type Guess } from './blindSpotLines'
import { clock, Duet } from './Duet'
import { Playback } from './playback'
import type { Question } from './question'
import { ReviewDialog } from './ReviewDialog'
import { applyReview, initialReview, sides } from './review'
import './player.css'
import './goodbye.css'
import './review.css'
import './blindspot.css'

const defaultNames = { me: 'Your side', parent: 'Their side' }

type TrackProps = {
  side: Side
  name: string
  active: boolean
  duration: number
  time: number
  links: Playback['links']
}

function Track({ side, name, active, duration, time, links }: TrackProps) {
  return (
    <div className={'track ' + side} aria-current={active}>
      <span className="side" title={name}>{name}</span>
      <div className="rail" aria-hidden="true">
        {links.map(link => {
          const { start, end } = link[side]
          return <span key={start} className="interval" style={{
            left: (start / duration) * 100 + '%',
            width: ((end - start) / duration) * 100 + '%',
          }} />
        })}
        <span className="pin" style={{ left: (time / duration) * 100 + '%' }} />
      </div>
      <span className="clock">
        {clock(time)}
        <span className="duration"> / {clock(duration).slice(0, 5)}</span>
      </span>
    </div>
  )
}

type PlayerProps = {
  result: PairResult
  buffers: Both<AudioBuffer>
  names?: Both<string>
  paused?: boolean
  setting?: string
  momentNames?: ReadonlyMap<number, string>
  goodbye?: string
  question?: Question
  exampleQuestions?: ExampleQuestions
  search?: MemorySearch
  isExample?: boolean
  entry?: 'listen' | 'play' | 'goodbye'
}

export function Player({ result: source, buffers, names = defaultNames, paused = false, momentNames, isExample,
  setting = '', goodbye = 'The parting point', question, exampleQuestions, search, entry = 'listen' }: PlayerProps) {
  const original = useMemo(() => initialReview(source), [source])
  const [saved, setSaved] = useState(original)
  const [editing, setEditing] = useState(false)
  const result = useMemo(() => applyReview(source, saved), [source, saved])
  const missing = sides.filter(side => !result.proposal.split[side])
  const liveSearch = exampleQuestions ? exampleSearch : search
  const compatible = sameSearchCuts(source, result)
  const notices: string[] = []
  if (!missing.length) {
    if (liveSearch && !compatible) notices.push(original.split.me && original.split.parent
      ? 'Live search needs the original verified goodbye points.'
      : 'Live search is unavailable with manually set goodbye points.')
    if (!result.proposal.links.length) notices.push('No shared moments. You can still hear both endings.')
    for (const side of sides) {
      if (!result.captions[side].length) notices.push(names[side] + ' has no English captions.')
      else if (result.captions[side].length < source.captions[side].length) {
        notices.push('Some captions are hidden for ' + names[side] + '.')
      }
    }
  }
  const review = () => setEditing(true)
  const compactReview = isExample && !missing.length && !notices.length
  return (
    <>
      {missing.length > 0 ? (
        <section className="review-required" aria-labelledby="missing-goodbye">
          <h2 id="missing-goodbye">Where did you say <i>goodbye?</i></h2>
          <p>{missing.length === 2
            ? 'Choose the last word before you parted in each recording.'
            : <>Choose the last word before you parted in “{names[missing[0]!]}”.</>}</p>
          <button className="copy" onClick={review} aria-haspopup="dialog">Set goodbye points</button>
        </section>
      ) : !compactReview && (
        <div className="review-bar">
          <p role="status">{notices.join(' ')}</p>
          <button onClick={review} aria-haspopup="dialog">Review moments</button>
        </div>
      )}
      {editing && (
        <ReviewDialog source={source} saved={saved} buffers={buffers} names={names}
          onCancel={() => setEditing(false)}
          onApply={draft => {
            setSaved(draft)
            setEditing(false)
          }} />
      )}
      {!missing.length && <Listening result={result} buffers={buffers} names={names} paused={paused || editing} setting={setting}
        onReview={compactReview ? review : undefined}
        exampleQuestions={exampleQuestions}
        search={compatible ? liveSearch : undefined}
        goodbye={goodbye} momentNames={momentNames} question={saved === original ? question : undefined}
        entry={saved === original ? entry : 'listen'} />}
    </>
  )
}

function Listening({ result, buffers, names, paused, setting, entry, goodbye, question: prompt, momentNames, exampleQuestions, search, onReview }:
  PlayerProps & Required<Pick<PlayerProps, 'names' | 'entry' | 'setting' | 'goodbye'>> & { onReview?: () => void }) {
  const [captions, setCaptions] = useState(true)
  const [guess, setGuess] = useState<Guess | null>(null)
  const [asking, setAsking] = useState(false)
  const [revealSeen, setRevealSeen] = useState(false)
  const [openView, setOpenView] = useState<'memory' | 'comparison' | null>(null)
  const returnFocus = useRef<HTMLButtonElement | null>(null)
  const pendingRevokes = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const [, refresh] = useReducer(n => n + 1, 0)
  const player = useMemo(() => new Playback(result, browserAudio(buffers), refresh, prompt), [result, buffers, prompt])
  const { side, times, position, bounds, playing, atGoodbye, caption, error, kind, question } = player.view()
  const ending = kind === 'ending'
  const scope = player.memoryScope(guess !== null)
  const savedQuestions = useMemo(() => scope && exampleQuestions?.(result, scope), [exampleQuestions, result, scope])

  useLayoutEffect(() => {
    if (entry === 'goodbye' && player.stop !== null) player.seek(player.stop)
    if (entry === 'play') player.toggle()
    return () => player.dispose()
  }, [player, entry])
  useEffect(() => {
    if (paused) player.pause()
  }, [paused, player])
  useEffect(() => {
    if (guess?.kind !== 'voice') return
    const url = guess.url
    const revokes = pendingRevokes.current
    const pending = revokes.get(url)
    if (pending !== undefined) {
      clearTimeout(pending)
      revokes.delete(url)
    }
    return () => {
      const timer = setTimeout(() => {
        revokes.delete(url)
        URL.revokeObjectURL(url)
      }, 0)
      revokes.set(url, timer)
    }
  }, [guess])
  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(update)
    function update() {
      refresh()
      frame = requestAnimationFrame(update)
    }
    return () => cancelAnimationFrame(frame)
  }, [playing])

  function choose(nextSide: Side) {
    if (needsGuess(nextSide, guess) && player.canFollow(nextSide)) {
      player.pause()
      setAsking(true)
      return
    }
    player.follow(nextSide)
  }

  function submitGuess(nextGuess: Guess) {
    setGuess(nextGuess)
    setAsking(false)
    player.follow('parent')
  }

  function open(view: 'memory' | 'comparison', button: HTMLButtonElement) {
    player.pause()
    returnFocus.current = button
    setOpenView(view)
  }

  function backToQuestion() {
    setOpenView(null)
    requestAnimationFrame(() => returnFocus.current?.focus())
  }

  if (player.stop === null) return <p role="status">Review your goodbye point before listening.</p>
  if (asking) {
    return (
      <GuessScreen
        otherSide={names.parent}
        paused={Boolean(paused)}
        onSubmit={submitGuess}
        onSkip={() => submitGuess({ kind: 'skipped' })}
        onBack={() => {
          setAsking(false)
          player.backToGoodbye()
        }}
      />
    )
  }
  if (atGoodbye) return <Goodbye player={player} otherSide={names.parent} label={goodbye} onChoose={choose} />
  if (question) {
    const comparison = blindSpotComparison(guess, side, scope, revealSeen)
    const canAsk = !!scope && !!(savedQuestions || search)
    return (
      <>
        {comparison && (comparison.automatic || openView === 'comparison') && (
          <RevealScreen result={result} buffers={buffers} guess={comparison.guess} otherSide={names.parent}
            heardBoth={comparison.heardBoth} paused={Boolean(paused)} revisiting={!comparison.automatic}
            onContinue={comparison.automatic ? () => setRevealSeen(true) : backToQuestion} />
        )}
        {openView === 'memory' && canAsk && (
          <AskMemory saved={savedQuestions} search={search} scope={scope} source={result} buffers={buffers} names={names}
            paused={Boolean(paused)} onBack={backToQuestion} />
        )}
        {!comparison?.automatic && <CallQuestion
          hidden={openView !== null}
          onCompare={comparison ? button => open('comparison', button) : undefined}
          onAsk={canAsk ? button => open('memory', button) : undefined}
          showHint={!!(exampleQuestions || search) && !scope}
          heardBoth={scope === 'both_endings'}
          player={player}
          question={question}
          side={side}
          playing={playing}
          error={error}
          onChoose={choose}
        />}
      </>
    )
  }

  const action = playing ? 'Pause' : 'Play'
  return (
    <section className={ending ? 'player after continuation' : 'player shared'} aria-label="Two recordings">
      {!ending ? (
        <Duet player={player} result={result} buffers={buffers} names={names} captions={captions}
          setting={setting} momentNames={momentNames} onReview={onReview} />
      ) : <div className="listening">
        <div className={'current ' + side}>
          <h2 aria-live="polite">
            <span>{names[side]}</span> / After goodbye
          </h2>
          <p className="caption" aria-live="polite">
            {captions && caption ? '“' + caption + '”' : ''}
          </p>
        </div>
        <div className="tracks">
          {(['me', 'parent'] as const).map(key => (
            <Track key={key} side={key} name={names[key]} active={side === key} duration={result.takes[key].duration}
              time={times[key]} links={[]} />
          ))}
        </div>
      </div>}

      <div className="controls">
        <button className="play" autoFocus={ending || entry === 'play'} aria-label={action} title={action} onClick={() => player.toggle()}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M6 4l14 8-14 8z'} />
          </svg>
        </button>
        <button className="restart" aria-label="Restart current passage" title="Restart current passage"
          onClick={() => player.seek(bounds.start)}>
          <svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" fill="none"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 10a8 8 0 1 1 2 8M4 4v6h6" />
          </svg>
        </button>
        <input type="range" aria-label={'Seek ' + names[side].toLowerCase()}
          aria-valuetext={clock(position)} value={position}
          min={bounds.start} max={bounds.end} step="0.001"
          onChange={event => player.seek(event.currentTarget.valueAsNumber)} />
        <button className="captions" aria-label="English captions" aria-pressed={captions && !!result.captions[side].length}
          disabled={!result.captions[side].length} title={result.captions[side].length ? 'English captions' : 'No English captions'}
          onClick={() => setCaptions(!captions)}><span>CC</span></button>
        {ending ? (
          <button className="switch" onClick={() => player.backToGoodbye()}>Back to goodbye</button>
        ) : (
          <button className="to-goodbye" onClick={() => player.backToGoodbye()}>Goodbye ↗</button>
        )}
      </div>
      {error && <p role="alert">Playback failed. Check your audio and try again.</p>}
    </section>
  )
}
