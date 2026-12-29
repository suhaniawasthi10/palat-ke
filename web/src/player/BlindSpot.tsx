import { useEffect, useMemo, useRef, useState } from 'react'
import type { PairResult } from '../../../shared/types'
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
    if (paused) audioRef.current?.pause()
  }, [paused])

  function startRecording() {
    stopPreview()
    stopCapture()
    revokePreview()
    setVoiceUrl(null)
    setMode('voice')
    setError('')
    setRecState('waiting')

    const capture = new Capture({
      recording() {
        setRecState('recording')
      },
      ready(file) {
        attempt.current = null
        setRecState('idle')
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
              <span className="guess-count" aria-live="polite">{text.length} / 300</span>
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

        {error && <p className="guess-error" role="alert">{error}</p>}

        <div className="question-actions guess-actions">
          <button type="button" className="copy" disabled={!canSubmit} onClick={handleSubmit}>
            Hear their side
          </button>
          <button type="button" className="quiet" onClick={handleSkip}>Skip</button>
        </div>

        <p className="guess-privacy">Your guess stays in this tab. It is not uploaded.</p>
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

type Threads3Props = {
  result: PairResult
  heardBoth: boolean
  guess: Exclude<Guess, { kind: 'skipped' }>
  paused: boolean
  onPlayGuess?: () => void
}

export function Threads3({ result, guess, paused, heardBoth, onPlayGuess }: Threads3Props) {
  const [view, setView] = useState<'imagined' | 'real'>('imagined')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const myLines = useMemo(() => heardBoth ? endingLines(result, 'me') : [], [result, heardBoth])
  const theirLines = useMemo(() => endingLines(result, 'parent'), [result])

  useEffect(() => {
    if (paused) audioRef.current?.pause()
  }, [paused])

  useEffect(() => {
    const audio = audioRef.current
    return () => { audio?.pause() }
  }, [view])

  return (
    <div className="threads3" aria-label="Three threads after goodbye">
      <svg className="threads3-graphic" viewBox="0 0 360 56" fill="none" aria-hidden="true">
        <path stroke="var(--orange)" d="M180 8 C180 34 60 22 60 54" />
        <path stroke="#ffe7ba" strokeDasharray="5 5" d="M180 8 L180 54" />
        <path stroke="var(--blue)" d="M180 8 C180 34 300 22 300 54" />
        <circle cx="180" cy="8" r="5" fill="var(--paper)" />
      </svg>

      <div className="threads3-grid">
        <article className="thread-card me">
          <h3>What you remembered</h3>
          {heardBoth ? <ThreadLines lines={myLines} language={result.takes.me.language} />
            : <p className="thread-original">Choose Keep going and listen to the end to compare your side.</p>}
        </article>

        <article className={'thread-card ' + (view === 'real' ? 'parent' : 'imagined')}>
          <div className="threads3-toggle" role="group" aria-label="Compare what you imagined and what they remember">
            <button
              type="button"
              aria-pressed={view === 'imagined'}
              onClick={() => setView('imagined')}
            >
              What you imagined
            </button>
            <button
              type="button"
              aria-pressed={view === 'real'}
              onClick={() => setView('real')}
            >
              What they remember
            </button>
          </div>

          {view === 'imagined' ? (
            <div className="thread-guess">
              <h3>What you imagined</h3>
              {guess.kind === 'text' ? (
                <blockquote>{guess.text}</blockquote>
              ) : (
                <audio ref={audioRef} controls src={guess.url} aria-label="Your recorded guess" onPlay={onPlayGuess} />
              )}
            </div>
          ) : (
            <div>
              <h3>What they remember</h3>
              <ThreadLines lines={theirLines} language={result.takes.parent.language} />
            </div>
          )}
        </article>
      </div>
    </div>
  )
}
