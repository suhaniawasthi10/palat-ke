import { useEffect, useMemo, useRef, useState } from 'react'
import type { Both, PairResult } from '../../../shared/types'
import { useClipPreview } from './useClipPreview'
import { Capture } from '../import/capture'
import { endingLines, type Guess, type Line } from './blindSpotLines'

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus()
}

function subjectName(parentLabel: string) {
  const suffix = '’s side'
  return parentLabel.endsWith(suffix) ? parentLabel.slice(0, -suffix.length) : 'they'
}

type GuessScreenProps = {
  otherSide: string
  paused: boolean
  onSubmit: (guess: Guess) => void
  onSkip: () => void
  onBack: () => void
}

export function GuessScreen({ otherSide, paused, onSubmit, onSkip, onBack }: GuessScreenProps) {
  const name = subjectName(otherSide)
  const [mode, setMode] = useState<'text' | 'voice'>('text')
  const [text, setText] = useState('')
  const [voiceUrl, setVoiceUrl] = useState<string | null>(null)
  const [recState, setRecState] = useState<'idle' | 'waiting' | 'recording'>('idle')
  const [interrupted, setInterrupted] = useState(false)
  const [error, setError] = useState('')

  const attempt = useRef<Capture | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const previewUrlRef = useRef<string | null>(null)
  const submittedUrlRef = useRef<string | null>(null)

  function revokePreview() {
    if (previewUrlRef.current && previewUrlRef.current !== submittedUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
    }
    previewUrlRef.current = null
  }

  function stopPreview() {
    audioRef.current?.pause()
  }

  function stopCapture() {
    attempt.current?.cancel()
    attempt.current = null
    setRecState('idle')
  }

  useEffect(() => {
    function interrupt() {
      attempt.current?.interrupt()
    }
    function checkVisibility() {
      if (document.hidden) interrupt()
    }
    window.addEventListener('pagehide', interrupt)
    document.addEventListener('visibilitychange', checkVisibility)
    return () => {
      window.removeEventListener('pagehide', interrupt)
      document.removeEventListener('visibilitychange', checkVisibility)
      attempt.current?.cancel()
      attempt.current = null
      if (previewUrlRef.current && previewUrlRef.current !== submittedUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
      }
      previewUrlRef.current = null
    }
  }, [])

  useEffect(() => {
    const audio = audioRef.current
    return () => { audio?.pause() }
  }, [voiceUrl])

  useEffect(() => {
    if (paused) {
      audioRef.current?.pause()
      attempt.current?.interrupt()
    }
  }, [paused])

  function startRecording() {
    stopPreview()
    stopCapture()
    revokePreview()
    setVoiceUrl(null)
    setMode('voice')
    setError('')
    setInterrupted(false)
    setRecState('waiting')

    const capture = new Capture({
      recording() {
        setRecState('recording')
      },
      ready(file, wasInterrupted) {
        attempt.current = null
        setRecState('idle')
        setInterrupted(wasInterrupted)
        const url = URL.createObjectURL(file)
        revokePreview()
        previewUrlRef.current = url
        setVoiceUrl(url)
      },
      error(message) {
        attempt.current = null
        setRecState('idle')
        setError(message)
        // Keep typing available when microphone access is denied or unavailable.
        setMode('text')
      },
    })
    attempt.current = capture
    void capture.start()
  }

  function switchToText() {
    stopPreview()
    stopCapture()
    revokePreview()
    setVoiceUrl(null)
    setMode('text')
  }

  const trimmed = text.trim()
  const canSubmit = mode === 'voice' ? voiceUrl !== null && recState === 'idle' : trimmed.length > 0

  function handleSubmit() {
    if (!canSubmit) return
    stopPreview()
    stopCapture()
    if (mode === 'voice' && voiceUrl) {
      submittedUrlRef.current = voiceUrl
      onSubmit({ kind: 'voice', url: voiceUrl })
      return
    }
    revokePreview()
    onSubmit({ kind: 'text', text: trimmed })
  }

  function handleSkip() {
    stopPreview()
    stopCapture()
    revokePreview()
    onSkip()
  }

  function handleBack() {
    stopPreview()
    stopCapture()
    revokePreview()
    onBack()
  }

  return (
    <section className="after blind-spot-guess" aria-labelledby="guess-heading">
      <div className="prompt guess-card">
        <p className="eyebrow">Before you listen</p>
        <h2 id="guess-heading" ref={focusHeading} tabIndex={-1}>
          After you said goodbye, what do you think {name} did?
        </h2>

        {mode === 'text' ? (
          <div className="guess-input">
            <label htmlFor="blind-spot-textarea">Your guess</label>
            <textarea
              id="blind-spot-textarea"
              maxLength={300}
              rows={3}
              value={text}
              onChange={event => setText(event.currentTarget.value)}
              placeholder="Write what you imagine happened next…"
            />
            <div className="guess-meta">
              <button type="button" className="quiet" onClick={startRecording}>Record instead</button>
              <span className="guess-count">{text.length} / 300</span>
            </div>
          </div>
        ) : (
          <div className="guess-input guess-voice">
            {recState === 'waiting' && (
              <p role="status">Waiting for microphone access…</p>
            )}
            {recState === 'recording' && (
              <>
                <p role="status">Recording your guess…</p>
                <button type="button" className="quiet" onClick={() => attempt.current?.stop()}>
                  Stop
                </button>
              </>
            )}
            {recState === 'idle' && voiceUrl && (
              <>
                {interrupted && <p role="status">Recording stopped early. Listen back or record again.</p>}
                <audio ref={audioRef} controls src={voiceUrl} aria-label="Recorded guess preview" />
                <button type="button" className="quiet" onClick={startRecording}>
                  Record again
                </button>
              </>
            )}
            <button type="button" className="quiet" onClick={switchToText}>
              Type instead
            </button>
          </div>
        )}

        {error && <p className="guess-error" role="alert">{error} You can type your guess or skip.</p>}

        <div className="question-actions guess-actions">
          <button type="button" className="copy" disabled={!canSubmit} onClick={handleSubmit}>
            Hear their side
          </button>
          <button type="button" className="quiet" onClick={handleSkip}>Skip</button>
        </div>

        <p className="guess-privacy">Your guess stays in this tab.</p>
      </div>

      <button type="button" className="quiet" onClick={handleBack}>Back to goodbye</button>
    </section>
  )
}

function ThreadLines({ lines, language }: { lines: Line[], language: string }) {
  if (!lines.length) {
    return <p className="thread-empty">No words available for this part.</p>
  }
  const lang = language && language !== 'unknown' ? language : undefined
  return (
    <ul className="thread-lines">
      {lines.map((line, index) => {
        const showEn = line.en !== undefined && line.en.trim() !== '' && line.en.trim() !== line.original.trim()
        return (
          <li key={`${line.start}-${index}`}>
            <p className="thread-original" lang={lang}>{line.original}</p>
            {showEn && <p className="thread-en">{line.en}</p>}
          </li>
        )
      })}
    </ul>
  )
}

type RevealProps = {
  result: PairResult
  buffers: Both<AudioBuffer>
  otherSide: string
  heardBoth: boolean
  guess: Exclude<Guess, { kind: 'skipped' }>
  paused: boolean
  revisiting: boolean
  onContinue: () => void
}

export function RevealScreen({ result, buffers, otherSide, heardBoth, guess, paused, revisiting, onContinue }: RevealProps) {
  const voice = useRef<HTMLAudioElement>(null)
  const { playing, toggle, stop, failed } = useClipPreview(buffers)
  const theirLines = useMemo(() => endingLines(result, 'parent'), [result])
  const myLines = useMemo(() => heardBoth ? endingLines(result, 'me') : [], [result, heardBoth])
  const cut = result.proposal.split.parent
  const opening = theirLines[0]
  const quote = opening?.en?.trim() || opening?.original

  useEffect(() => {
    const audio = voice.current
    return () => { audio?.pause() }
  }, [])

  useEffect(() => {
    if (paused) {
      voice.current?.pause()
      stop()
    }
  }, [paused, stop])

  function replay() {
    if (!cut) return
    voice.current?.pause()
    toggle('ending', 'parent', cut.resumeSeconds, result.takes.parent.duration)
  }

  return (
    <section className="after reveal" aria-labelledby="reveal-title" onKeyDown={event => {
      if (revisiting && event.key === 'Escape') onContinue()
    }}>
      <div className="reveal-body">
        <h2 id="reveal-title" tabIndex={-1} ref={focusHeading}>You imagined</h2>
        {guess.kind === 'text'
          ? <blockquote dir="auto" className="reveal-guess">“{guess.text}”</blockquote>
          : <audio ref={voice} controls src={guess.url} aria-label="Your recorded guess" onPlay={stop} />}

        <svg className="reveal-threads" viewBox="0 0 360 48" fill="none" aria-hidden="true">
          <path stroke="#ffe7ba" strokeDasharray="4 5" d="M1 12C85 12 113 46 180 24S277 10 359 34" />
          <path stroke="var(--blue)" d="M1 34C91 34 121 1 180 24S266 41 359 12" />
          <circle cx="180" cy="24" r="4" fill="var(--paper)" />
        </svg>

        <h3>{otherSide}</h3>
        {quote && <blockquote dir="auto" className="reveal-quote">“{quote}”</blockquote>}
        <div className="reveal-tools">
          {cut && <button className="quiet" onClick={replay}>
            <span aria-hidden="true">{playing ? '■' : '▶'}</span>
            {playing ? 'Stop replay' : 'Hear it again'}
          </button>}
          <details>
            <summary>{heardBoth ? 'Read both endings' : 'Read transcript'}</summary>
            <div className="reveal-transcript">
              {heardBoth && <h4>{otherSide}</h4>}
              <ThreadLines lines={theirLines} language={result.takes.parent.language} />
              {heardBoth && <>
                <h4>Your side</h4>
                <ThreadLines lines={myLines} language={result.takes.me.language} />
              </>}
            </div>
          </details>
        </div>
        {failed && <p role="alert">Couldn’t replay this ending. Try again or read the transcript.</p>}
        <button className="copy" onClick={onContinue}>
          {revisiting ? 'Back to story' : <>Continue <span aria-hidden="true">→</span></>}
        </button>
      </div>
    </section>
  )
}
