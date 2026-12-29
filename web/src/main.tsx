import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import './style.css'
import { Threads } from './Threads'
import { PrivateSession } from './import/PrivateSession'
import { Player } from './player/Player'
import { validCut } from './player/review'
import { loadRelease, type Example } from './example'

declare const __HAS_EXAMPLE__: boolean
const preview: Example | null = import.meta.env.DEV && !__HAS_EXAMPLE__
  ? (await import('./FixturePreview')).example : null
let released: Promise<Example | null> | undefined

type Screen = 'home' | 'create' | 'play' | 'goodbye' | 'listen'

function currentScreen(): Screen {
  const query = new URLSearchParams(location.search)
  if (query.has('create')) return 'create'
  if ((__HAS_EXAMPLE__ || preview) && (query.has('example') || query.has('review'))) {
    return query.get('example') === 'goodbye' ? 'goodbye' : 'listen'
  }
  return 'home'
}

function App() {
  const [screen, setScreen] = useState(currentScreen)
  const [example, setExample] = useState<Example | undefined | null>(__HAS_EXAMPLE__ ? undefined : preview)
  const [cleanupFailed, setCleanupFailed] = useState(false)
  const [help, setHelp] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (screen === 'create' || example !== undefined) return
    released ??= loadRelease()
    void released.then(setExample)
  }, [screen, example])

  useEffect(() => {
    function restore() {
      dialog.current?.close()
      setScreen(currentScreen())
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])

  function home() {
    history.replaceState(null, '', location.pathname)
    setScreen('home')
  }

  function start(target: 'goodbye' | 'play') {
    history.pushState(null, '', target === 'goodbye' ? '?example=goodbye' : '?example')
    // Keep the audio start in the click gesture, including on mobile Safari.
    flushSync(() => setScreen(target))
  }

  function retryExample() {
    released = undefined
    setExample(undefined)
  }

  const landing = screen === 'home' || !example
  return (
    <>
      {cleanupFailed && (
        <div className="cleanup-warning" role="alert">
          We couldn’t confirm deletion on the server. The previous job may remain until it expires.
          <button onClick={() => setCleanupFailed(false)}>Dismiss</button>
        </div>
      )}
      {screen === 'create' ? (
        <PrivateSession onExit={home} onCleanupFailure={() => setCleanupFailed(true)} />
      ) : (
        <main className={landing ? 'cover' : 'example'}>
          <header>
            <button className="brand" aria-label="Palat Ke home" onClick={home}>
              <img src="/mark.svg" width="52" height="28" alt="" />
              {!landing && <span>Palat <i>Ke.</i></span>}
            </button>
            {!landing && example && <span className="example-label">Preprocessed · {example.description}</span>}
            <button className="how" aria-haspopup="dialog" onClick={() => {
              setHelp(true)
              dialog.current?.showModal()
            }}>How it works <span aria-hidden="true">↗</span></button>
          </header>
          {landing || !example ? <Home start={start} example={example} retry={retryExample} /> : (
            <Player {...example} isExample paused={help} entry={screen === 'goodbye' ? 'goodbye' : screen === 'play' ? 'play' : 'listen'} />
          )}
        </main>
      )}
      <dialog className="guide" ref={dialog} aria-labelledby="guide-title" onClose={() => setHelp(false)}>
        <h2 id="guide-title" tabIndex={-1}>How it <i>works.</i></h2>
        <ol>
          <li><strong>Start with one goodbye.</strong> Play the example or record your two stories separately. Both of you approve before processing.</li>
          <li><strong>Switch voices.</strong> At a shared moment, tap the divider to hear the other side. You’ll return to where you left off.</li>
          <li><strong>Choose a path.</strong> “Keep going” follows you. Choose “Turn back” to guess what happened next, then hear their side.</li>
          <li><strong>What would you ask them?</strong> Once you’ve heard their full ending, search the recordings or take a question into your next call.</li>
        </ol>
        <form method="dialog"><button className="cream">Got it</button></form>
      </dialog>
    </>
  )
}

function Home({ start, example, retry }: {
  start: (target: 'goodbye' | 'play') => void
  example: Example | null | undefined
  retry: () => void
}) {
  const stop = example && validCut(example.result.takes.me, example.result.proposal.split.me)?.stopSeconds
  const failed = __HAS_EXAMPLE__ && example === null
  return (
    <>
      <div className="title">
        <h1>Palat <i>Ke.</i></h1>
        <p>One goodbye. Two ways home.</p>
        <div className="home-actions">
          <button className="cream" disabled={!example && !failed} aria-describedby="example-state"
            aria-busy={example === undefined} onClick={failed ? retry : () => start('play')}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2Q2 1 3 1.5L13 6.4Q14 7 13 7.6L3 12.5Q2 13 2 12Z" fill="currentColor"/></svg>
            {failed ? 'Try again' : 'Play example'}
          </button>
          <a className="create-story" href="?create">Create your own <span aria-hidden="true">↗</span></a>
        </div>
        <small id="example-state" role="status">
          {failed ? 'Couldn’t load the example. Check your connection.' :
            example ? 'Preprocessed · ' + example.description :
            example === undefined ? 'Loading example…' : 'Example unavailable'}
        </small>
      </div>
      <Threads />
      <footer>
        {example ? <span>{example.setting} <b>/</b> {example.people}</span> : <span>Two recordings <b>/</b> One shared memory</span>}
        {stop != null && <button onClick={() => start('goodbye')}>
          Jump to goodbye <time>{String(Math.floor(stop / 60)).padStart(2, '0')}:{(stop % 60).toFixed(1).padStart(4, '0')}</time> ↗
        </button>}
      </footer>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
