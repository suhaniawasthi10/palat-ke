import { useEffect, useLayoutEffect, useMemo, useReducer, useState } from 'react'
import type { Both, PairResult, Side } from '../../../shared/types'
import { browserAudio } from './audio'
import { CallQuestion, Goodbye } from './Goodbye'
import { Playback } from './playback'
import { ReviewDialog } from './ReviewDialog'
import { applyReview, initialReview, sides } from './review'
import './player.css'
import './goodbye.css'
import './review.css'

const defaultNames = { me: 'Your side', parent: 'Their side' }

function clock(seconds: number) {
  const hundredths = Math.round(seconds * 100)
  const minutes = Math.floor(hundredths / 6000)
  return String(minutes).padStart(2, '0') + ':' + ((hundredths % 6000) / 100).toFixed(2).padStart(5, '0')
}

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
  entry?: 'listen' | 'play' | 'goodbye'
}

export function Player({ result: source, buffers, names = defaultNames, paused = false, entry = 'listen' }: PlayerProps) {
  const original = useMemo(() => initialReview(source), [source])
  const [saved, setSaved] = useState(original)
  const [editing, setEditing] = useState(false)
  const result = useMemo(() => applyReview(source, saved), [source, saved])
  const missing = sides.filter(side => !result.proposal.split[side])
  const notices: string[] = []
  if (missing.length) {
    for (const side of missing) notices.push(names[side] + ' needs a goodbye point.')
  } else {
    if (!result.proposal.links.length) notices.push('No shared moments. Both endings are available.')
    for (const side of sides) {
      if (!result.captions[side].length) notices.push(names[side] + ' has no English captions.')
      else if (result.captions[side].length < source.captions[side].length) {
        notices.push(names[side] + ' has some hidden captions.')
      }
    }
  }
  return (
    <>
      <div className="review-bar">
        <p role="status">{notices.join(' ')}</p>
        <button onClick={() => setEditing(true)} aria-haspopup="dialog">
          {missing.length ? 'Set goodbye points' : 'Review moments'}
        </button>
      </div>
      {editing && (
        <ReviewDialog source={source} saved={saved} buffers={buffers} names={names}
          onCancel={() => setEditing(false)}
          onApply={draft => {
            setSaved(draft)
            setEditing(false)
          }} />
      )}
      {!missing.length && <Listening result={result} buffers={buffers} names={names} paused={paused || editing}
        entry={saved === original ? entry : 'listen'} />}
    </>
  )
}

function Listening({ result, buffers, names, paused, entry }: Required<PlayerProps>) {
  const [captions, setCaptions] = useState(true)
  const [, refresh] = useReducer(n => n + 1, 0)
  const player = useMemo(() => new Playback(result, browserAudio(buffers), refresh), [result, buffers])
  const { side, times, position, bounds, playing, link, atGoodbye, caption, error, kind, question } = player.view()
  const ending = kind === 'ending'
  const count = player.links.length

  useLayoutEffect(() => {
    if (entry === 'goodbye' && player.stop !== null) player.seek(player.stop)
    if (entry === 'play') player.toggle()
    return () => player.dispose()
  }, [player, entry])
  useEffect(() => {
    if (paused) player.pause()
  }, [paused, player])
  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(update)
    function update() {
      refresh()
      frame = requestAnimationFrame(update)
    }
    return () => cancelAnimationFrame(frame)
  }, [playing])

  if (player.stop === null) return <p role="status">Review your goodbye point before listening.</p>
  if (atGoodbye) return <Goodbye player={player} otherSide={names.parent} />
  if (question) {
    return <CallQuestion player={player} question={question} side={side} playing={playing} error={error} />
  }

  const action = playing ? 'Pause' : 'Play'
  const jump = player.links.find(item => item.me.start > position) ?? player.links[0]
  const context = ending ? 'After goodbye' : count + ' shared ' + (count === 1 ? 'moment' : 'moments')

  return (
    <section className={ending ? 'player after continuation' : 'player'} aria-label="Two recordings">
      <div className="listening">
        <div className={'current ' + side}>
          <h2 aria-live="polite">
            <span>{names[side]}</span> / {context}
          </h2>
          <p className="caption" aria-live="polite">
            {captions && caption ? '“' + caption + '”' : ''}
          </p>
        </div>
        <div className="tracks">
          {(['me', 'parent'] as const).map(key => (
            <Track key={key} side={key} name={names[key]} active={side === key} duration={result.takes[key].duration}
              time={times[key]} links={ending ? [] : player.links} />
          ))}
        </div>
      </div>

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
        ) : link ? (
          <button className="switch" onClick={() => player.switchSide()}>
            <span aria-hidden="true">⇄</span>{kind === 'visit' ? 'Return to your side' : 'Hear their side'}
          </button>
        ) : jump && (
          <button className="switch" onClick={() => player.seek(jump.me.start)}>
            {jump.me.start > position ? 'Next shared moment' : 'Back to shared moment'}
          </button>
        )}
      </div>
      {error && <p role="alert">Playback failed. Check your audio and try again.</p>}
    </section>
  )
}
