import { useEffect, useRef, useState } from 'react'
import type { Both } from '../../../shared/types'
import { Player } from '../player/Player'
import { PairJob, type PairState } from './pairJob'
import type { Take } from './session'

const progress = {
  sending: 'Sending both recordings…',
  queued: 'Waiting to begin…',
  checking: 'Checking progress…',
  transcribing: 'Listening to both sides…',
  aligning: 'Finding shared moments…',
  translating: 'Preparing English captions…',
  decoding: 'Opening your recordings…',
}

type Props = {
  takes: Both<Take>
  names: Both<string>
  paused: boolean
  onBack: () => void
  onCleanupFailure: () => void
}

function focusTitle(heading: HTMLHeadingElement | null) {
  heading?.focus()
}

export function ProcessPair({ takes, names, paused, onBack, onCleanupFailure }: Props) {
  const [state, setState] = useState<PairState>({ kind: 'idle' })
  const active = useRef<PairJob | null>(null)

  useEffect(() => {
    function dispose() {
      void active.current?.cancel()
      active.current = null
    }
    function leave() {
      dispose()
      setState({ kind: 'idle' })
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      dispose()
    }
  }, [])

  function submit() {
    if (active.current) return
    active.current = new PairJob(takes, setState, onCleanupFailure)
    void active.current.start()
  }

  if (state.kind === 'ready') {
    const warnings = [...new Set(state.result.proposal.warnings)]
    return (
      <div className="story">
        <div className="story-bar">
          <button onClick={onBack}>← Back to recordings</button>
          <p className="session-label" role="status">
            {state.fixture ? 'Test fixture · Simulated results' : 'Private playback'}
          </p>
        </div>
        {warnings.length > 0 && (
          <details className="story-warnings">
            <summary>Processing notes ({warnings.length})</summary>
            <ul>{warnings.map(message => <li key={message}>{message}</li>)}</ul>
          </details>
        )}
        <Player result={state.result} buffers={state.buffers} names={names} paused={paused} search={state.search} />
      </div>
    )
  }

  return (
    <div className="session-center">
      <p className="session-label">Private session</p>
      {state.kind === 'idle' && (
        <>
          <h1 ref={focusTitle} tabIndex={-1}>Both sides are <i>ready.</i></h1>
          <p>Send both approved recordings to the server. In live mode, Sarvam transcribes them, finds shared moments and prepares English captions.</p>
          {import.meta.env.DEV && <p className="fixture-hint">Using the test server? Choose the 6s and 8s test files for simulated results.</p>}
          <button className="primary" onClick={submit}>Process recordings</button>
        </>
      )}
      {state.kind === 'pending' && (
        <>
          <h1 role="status" aria-live="polite">{progress[state.stage]}</h1>
          <p>{state.stage === 'sending' ? 'The server may take a minute to wake up. Keep this tab open.' :
            'Keep this tab open. Your original files will play from this device.'}</p>
          <progress aria-label="Processing recordings" />
        </>
      )}
      {state.kind === 'error' && (
        <>
          <h1 ref={focusTitle} tabIndex={-1}>We couldn’t open your story.</h1>
          <p role="alert">{state.message}</p>
          {state.retry === 'check' && (
            <button className="primary" onClick={() => void active.current?.checkAgain()}>Check again</button>
          )}
          {state.retry === 'submit' && (
            <button className="primary" onClick={() => {
              void active.current?.cancel()
              active.current = null
              setState({ kind: 'idle' })
            }}>Review before retrying</button>
          )}
        </>
      )}
      <button className="back-to-pair" onClick={onBack}>
        {state.kind === 'pending' ? 'Cancel processing' : 'Back to recordings'}
      </button>
    </div>
  )
}
