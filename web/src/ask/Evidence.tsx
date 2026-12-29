import { useEffect, useLayoutEffect, useMemo, useReducer } from 'react'
import type { EvidencePassage } from '../../../shared/ask'
import type { Both } from '../../../shared/types'
import { browserAudio } from '../player/audio'
import { clock } from '../player/Duet'
import { peaks } from '../player/wave'
import { Excerpts } from './excerpts'

function Wave({ clip, buffer, progress }: { clip: EvidencePassage, buffer: AudioBuffer, progress: number }) {
  const bars = useMemo(() => {
    const bins = peaks(buffer, clip.endSeconds, 82, clip.startSeconds)
    return Array.from(bins, (peak, i) => {
      const height = 1 + peak * 22
      return 'M' + (i * 4 + 2) + ' ' + (24 - height) + 'v' + height * 2
    }).join('')
  }, [buffer, clip])
  return <span className="excerpt-wave" aria-hidden="true">
    <svg viewBox="0 0 328 48" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="2">
      <path d={bars} opacity=".65" />
      <path d={bars} stroke="var(--paper)" style={{ clipPath: 'inset(0 ' + (1 - progress) * 100 + '% 0 0)' }} />
    </svg>
  </span>
}

export function Evidence({ passages, buffers, names, paused }: {
  passages: EvidencePassage[], buffers: Both<AudioBuffer>, names: Both<string>, paused: boolean
}) {
  const [, refresh] = useReducer(n => n + 1, 0)
  const player = useMemo(() => new Excerpts(passages, browserAudio(buffers), refresh), [passages, buffers])
  const { playing, index, time, failed, sequence } = player.view()
  const pair = passages.length === 2 && passages[0]!.speaker !== passages[1]!.speaker

  useLayoutEffect(() => () => player.dispose(), [player])
  useEffect(() => { if (paused) player.pause() }, [player, paused])
  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(update)
    function update() {
      refresh()
      frame = requestAnimationFrame(update)
    }
    return () => cancelAnimationFrame(frame)
  }, [playing])

  return (
    <div className="evidence">
      {pair && (
        <svg className="excerpt-join" aria-hidden="true" viewBox="0 0 360 38" fill="none">
          <path className={passages[0]!.speaker} stroke="var(--accent)" d="M180 4C180 33 2 2 2 38" />
          <path className={passages[1]!.speaker} stroke="var(--accent)" d="M180 4C180 33 358 2 358 38" />
          <circle cx="180" cy="4" r="4" fill="var(--paper)" />
        </svg>
      )}
      <div className="excerpts">
        {passages.map((clip, i) => {
          const { speaker, startSeconds, endSeconds, captions } = clip
          const active = index === i
          const action = !active ? 'Play' : playing ? 'Pause' : 'Resume'
          const progress = active ? (time - startSeconds) / (endSeconds - startSeconds) : 0
          const timestamp = clock(startSeconds)
          return (
            <article className={'excerpt ' + speaker} key={speaker + clip.wordIds[0]}>
              <div className="excerpt-meta">
                <strong>{names[speaker]}{clip.role === 'context' && ' · Context'}</strong>
                <time>{timestamp} – {clock(endSeconds)}</time>
              </div>
              <button className="excerpt-play" onClick={() => player.toggle(i)}
                aria-label={action + ' ' + names[speaker] + ' at ' + timestamp}>
                <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
                  <path d={active && playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M7 4l13 8-13 8z'} />
                </svg>
                <Wave clip={clip} buffer={buffers[speaker]} progress={progress} />
              </button>
              {captions.length ? <>
                <p className="excerpt-caption">{captions.map(cue => (
                  <span key={cue.start} aria-current={active && time >= cue.start && time < cue.end}>
                    {cue.en}{' '}
                  </span>
                ))}</p>
                <details><summary>Original transcript</summary><p dir="auto">{clip.transcript}</p></details>
              </> : <p className="excerpt-caption" dir="auto">{clip.transcript}</p>}
            </article>
          )
        })}
      </div>
      <div className="evidence-controls">
        {passages.length > 1 && <button className="copy" onClick={() => {
          if (sequence) player.toggle(index)
          else player.listenAll()
        }}>
          {sequence ? playing ? 'Pause' : 'Resume' : pair ? 'Listen to both' : 'Play all clips'}
        </button>}
        {index !== -1 && <button className="quiet" onClick={() => player.stop()}>Stop</button>}
      </div>
      {failed && <p role="alert">Couldn’t play this excerpt. Please try again.</p>}
    </div>
  )
}
