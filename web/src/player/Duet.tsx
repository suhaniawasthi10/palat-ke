import { useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import type { Both, PairResult } from '../../../shared/types'
import { Waveforms } from './Waveforms'
import { sides } from './review'
import { shouldSwitch } from './wave'
import type { Playback } from './playback'
import './duet.css'

type Props = {
  player: Playback
  result: PairResult
  buffers: Both<AudioBuffer>
  names: Both<string>
  captions: boolean
  setting?: string
  momentNames?: ReadonlyMap<number, string>
  onReview?: () => void
}

export function clock(seconds: number) {
  const hundredths = Math.round(seconds * 100)
  return String(Math.floor(hundredths / 6000)).padStart(2, '0') + ':' +
    ((hundredths % 6000) / 100).toFixed(2).padStart(5, '0')
}

export function Duet({ player, result, buffers, names, captions, setting, momentNames, onReview }: Props) {
  const { position, side, times, link, caption } = player.view()
  const [drag, setDrag] = useState<{ at: number, gesture: string }>()
  const pointer = useRef<{ id: number, x: number, y: number, gesture: string } | null>(null)
  const gesture = side + '/' + link?.me.start
  const home = side === 'me' ? .63 : .37
  const divider = drag?.gesture === gesture ? drag.at : home
  const next = player.links.find(item => item.me.start > position) ?? player.links[0]
  const other = names.parent === 'Their side' ? 'their side' : names.parent
  const action = side === 'me' ? 'Hear ' + other : 'Return to your side'

  function cancel() {
    pointer.current = null
    setDrag(undefined)
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const start = pointer.current
    if (!start || event.pointerId !== start.id || start.gesture !== gesture) return
    cancel()
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.hypot(dx, dy) < 8 || shouldSwitch(side, dx, dy)) player.switchSide()
  }

  return (
    <div className={'duet on-' + side} style={{ '--split': divider * 100 + '%' } as CSSProperties}>
      <div className="scenery" aria-hidden="true" />
      <div className="voices">
        <div className={'words ' + side}>
          <h2>{names[side]}{setting && ' / ' + setting}</h2>
          <p aria-live="polite" className="caption"
            data-length={caption && caption.length > 110 ? 'long' : caption && caption.length > 55 ? 'medium' : 'short'}>
            {captions && caption}
          </p>
        </div>
        {link && (
          <button className="divider" aria-label={'Switch perspective · ' + action}
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0) return
              pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, gesture }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              const start = pointer.current
              if (start?.id === event.pointerId && start.gesture === gesture) {
                setDrag({ at: Math.max(.22, Math.min(.78, home + (event.clientX - start.x) / innerWidth)), gesture })
              }
            }}
            onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={cancel}
            onClick={event => { if (event.detail === 0) player.switchSide() }}
            onKeyDown={event => {
              if (event.key === (side === 'me' ? 'ArrowLeft' : 'ArrowRight') && !event.repeat) player.switchSide()
            }}><span aria-hidden="true">↔</span></button>
        )}
        {next && (
          <button className={link ? 'switch' : 'switch next-moment'}
            onClick={() => link ? player.switchSide() : player.jump(next)}>
            {link ? action : next.me.start > position ? 'Next moment' : 'First moment'}
          </button>
        )}
      </div>
      <div className="voice-times">
        {sides.map(key => (
          <div key={key} className={'track ' + key} aria-current={side === key}>
            <span>{names[key]}</span> <time>{clock(times[key])}</time>
          </div>
        ))}
      </div>
      <Waveforms buffers={buffers} result={result} times={times} links={player.links}
        divider={divider} side={side} linked={!!link} />
      {player.links.length > 0 && <div className="moment-strip">
        <div className="moments" role="group" aria-label="Shared moments">
          {player.links.map((moment, index) => (
            <button key={moment.me.start} aria-current={moment === link}
              title={moment.me.text + ' · ' + clock(moment.me.start) + ' / ' + clock(moment.parent.start)}
              onClick={() => player.jump(moment)}>
              <span>{momentNames?.get(moment.me.ids[0]) || moment.me.text || 'Moment ' + (index + 1)}</span>
            </button>
          ))}
        </div>
        {onReview && (
          <button className="review-shortcut" onClick={onReview} aria-haspopup="dialog"
            aria-label="Review moments" title="Review moments">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20"
              stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none">
              <path d="M2 6h3m4 0h9M2 14h9m4 0h3" />
              <circle cx="7" cy="6" r="2" /><circle cx="13" cy="14" r="2" />
            </svg>
          </button>
        )}
      </div>}
    </div>
  )
}
