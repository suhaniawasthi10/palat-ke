import { useEffect, useReducer, useRef, useState, type RefObject } from 'react'
import type { Side } from '../../../shared/types'
import { Threads } from '../Threads'
import { ProcessPair } from './ProcessPair'
import { Recorder } from './Recorder'
import { inspectRecording, playbackError } from './recording'
import { bothApproved, initialSession, sessionReducer } from './session'
import './private.css'

function ChooseFile({ label, onSelect, replace = false }: {
  label: string
  onSelect: (file: File) => void
  replace?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input hidden ref={input} type="file" accept="audio/*,.m4a,.mp3,.wav,.aac,.ogg,.opus,.webm,.flac"
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) onSelect(file)
        }} />
      <button className="file-action" onClick={() => input.current?.click()}
        aria-label={(replace ? 'Replace file for ' : 'Choose file for ') + label}>
        {replace ? 'Replace file' : 'Choose file'} <span aria-hidden="true">↗</span>
      </button>
    </>
  )
}

function AudioReview({ file, onError, audioRef }: {
  file: File
  onError: () => void
  audioRef: RefObject<HTMLAudioElement | null>
}) {
  useEffect(() => {
    const audio = audioRef.current!
    const url = URL.createObjectURL(file)
    audio.disableRemotePlayback = true
    audio.src = url
    return () => {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
    }
  }, [audioRef, file])

  return (
    <audio controls ref={audioRef} aria-label="Private preview" preload="metadata"
      controlsList="nodownload noremoteplayback"
      onError={event => { if (event.currentTarget.error) onError() }} />
  )
}

function durationLabel(seconds: number) {
  const total = Math.round(seconds)
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
}

function focusTitle(heading: HTMLHeadingElement | null) {
  heading?.focus()
}

export function PrivateSession({ onExit, onCleanupFailure }: { onExit: () => void, onCleanupFailure: () => void }) {
  const [{ screen, takes }, dispatch] = useReducer(sessionReducer, initialSession)
  const [relationship, setRelationship] = useState('')
  const [recordingSide, setRecordingSide] = useState<Side | null>(null)
  const [interrupted, setInterrupted] = useState<Side | null>(null)
  const [clearing, setClearing] = useState(false)
  const clearDialog = useRef<HTMLDialogElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const names = { me: 'Your side', parent: relationship.trim() ? relationship.trim() + '’s side' : 'Their side' }
  const approvals = Number(!!takes.me?.approved) + Number(!!takes.parent?.approved)
  const hasFiles = !!takes.me || !!takes.parent || screen.kind === 'reading' || !!recordingSide

  useEffect(() => {
    if (!hasFiles) return
    function confirmExit(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', confirmExit)
    return () => window.removeEventListener('beforeunload', confirmExit)
  }, [hasFiles])

  async function select(side: Side, file: File, wasInterrupted = false) {
    setRecordingSide(null)
    if (wasInterrupted) setInterrupted(side)
    else if (interrupted === side) setInterrupted(null)
    const other = side === 'me' ? 'parent' : 'me'
    dispatch({ type: 'select', side, file })
    const checked = await inspectRecording(file, takes[other]?.file)
    if (checked.error !== undefined) dispatch({ type: 'failed', file, message: checked.error })
    else dispatch({ type: 'loaded', file, duration: checked.duration })
  }

  function showPair() {
    dispatch({ type: 'pair' })
  }

  function content() {
    if (recordingSide) {
      return <Recorder side={recordingSide} name={names[recordingSide]}
        onCancel={() => setRecordingSide(null)}
        onReady={(file, stopped) => select(recordingSide, file, stopped)} />
    }
    if (screen.kind === 'pair') {
      return (
        <div className="pair-layout">
          <div className="invitation">
            <p className="session-label">Two recordings · One goodbye</p>
            <h1 ref={focusTitle} tabIndex={-1}>Where did you last see each other? <i>What did you do next?</i></h1>
            <p>Take turns in private. Record here or choose a file, in any language. Aim for 45–90 seconds each.</p>
          </div>
          <div className="take-list">
            <label className="relationship">Who stayed behind? <span>(optional)</span>
              <input type="text" maxLength={32} autoComplete="off" placeholder="Name or relationship, e.g. Mum"
                value={relationship} onChange={event => setRelationship(event.target.value)} />
            </label>
            {(['me', 'parent'] as const).map(side => {
              const take = takes[side]
              return (
                <div className={'take-row ' + side} key={side}>
                  <div>
                    <h2>{names[side]}</h2>
                    <p>{take
                      ? durationLabel(take.duration) + (take.approved ? ' · Approved' : ' · Awaiting consent')
                      : side === 'me' ? 'The person who left' : 'The person who stayed'}</p>
                  </div>
                  {take ? (
                    <button className="file-action" aria-label={'Review ' + names[side]}
                      onClick={() => dispatch({ type: 'review', side })}>Review <span aria-hidden="true">→</span></button>
                  ) : (
                    <div className="take-options">
                      <button className="record-action" aria-label={'Record ' + names[side]}
                        onClick={() => setRecordingSide(side)}>Record</button>
                      <ChooseFile label={names[side]} onSelect={file => select(side, file)} />
                    </div>
                  )}
                </div>
              )
            })}
            <div className="pair-actions">
              <span role="status">{approvals} of 2 approved</span>
              <button className="primary" disabled={!bothApproved(takes)}
                onClick={() => dispatch({ type: 'continue' })}>Continue <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )
    }

    if (screen.kind === 'ready') {
      return bothApproved(takes) && (
        <ProcessPair takes={takes} names={names} paused={clearing} onBack={showPair} onCleanupFailure={onCleanupFailure} />
      )
    }

    const side = screen.side
    const take = takes[side]
    return (
      <div className={'review ' + side}>
        <p className="session-label">Private review</p>
        <h1 tabIndex={-1} ref={focusTitle}>{names[side]}</h1>
        {screen.kind === 'reading' && <p role="status">Checking this recording…</p>}
        {screen.kind === 'error' && <p role="alert">{screen.message}</p>}
        {take && (
          <>
            <p className="file-name">{take.file.name}</p>
            {interrupted === side && <p role="alert">The microphone was interrupted. Check the ending before you approve.</p>}
            <AudioReview audioRef={audioRef} file={take.file}
              onError={() => dispatch({ type: 'failed', file: take.file, message: playbackError })} />
          </>
        )}
        <div className="file-options">
          <ChooseFile label={names[side]} replace={!!take} onSelect={file => select(side, file)} />
          <button onClick={() => setRecordingSide(side)}>{take ? 'Retake' : 'Record'}</button>
          {take && <button onClick={() => dispatch({ type: 'discard' })}>Discard take</button>}
        </div>
        {take && (
          <>
            <label className="consent">
              <input type="checkbox" checked={take.approved}
                onChange={event => dispatch({ type: 'consent', approved: event.target.checked })} />
              I agree to share this take privately with the other speaker and have Sarvam process it for transcription,
              matching, English subtitles and optional searches of the transcript.
            </label>
            <p className="consent-note">The question for your next call will come from your words. Public use requires separate permission.</p>
          </>
        )}
        <button className="primary" onClick={showPair}>{take ? 'Done' : 'Back to recordings'}</button>
      </div>
    )
  }

  return (
    <main className="private-session">
      <header>
        <div className="brand"><img src="/mark.svg" width="50" height="27" alt="" />Palat <i>Ke.</i></div>
        {recordingSide ? null : hasFiles
          ? <button onClick={() => {
              audioRef.current?.pause()
              setClearing(true)
              clearDialog.current?.showModal()
            }}>Clear session</button>
          : <button onClick={onExit}>Back to home</button>}
      </header>
      <div key={screen.kind} className="session-body">{content()}</div>
      <Threads />
      <footer>
        <svg width="14" height="16" viewBox="0 0 16 18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <rect x="2" y="7" width="12" height="9" rx="2" /><path d="M5 7V5a3 3 0 0 1 6 0v2" />
        </svg>
        {screen.kind === 'ready'
          ? 'Clearing this session requests deletion of the server job. Your originals stay on this device.'
          : 'Files stay in this tab until you choose to process both recordings.'}
      </footer>
      <dialog ref={clearDialog} aria-labelledby="clear-title" onClose={() => setClearing(false)}>
        <h2 id="clear-title">Clear this session?</h2>
        <p>This removes both takes and approvals from this tab and requests deletion of any submitted job. Recordings made here will be lost. Imported files stay on your device.</p>
        <form method="dialog">
          <button>Cancel</button>
          <button className="primary" type="button" onClick={onExit}>Clear and exit</button>
        </form>
      </dialog>
    </main>
  )
}
