import { StrictMode, lazy, Suspense, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'
import { Threads } from './Threads'
import { PrivateSession } from './import/PrivateSession'

const FixturePreview = import.meta.env.DEV ? lazy(() => import('./FixturePreview')) : null

function App() {
  const [creating, setCreating] = useState(false)
  const [cleanupFailed, setCleanupFailed] = useState(false)

  return (
    <>
      {cleanupFailed && (
        <div className="cleanup-warning" role="alert">
          We couldn’t confirm deletion on the server. The previous job may remain until it expires.
          <button onClick={() => setCleanupFailed(false)}>Dismiss</button>
        </div>
      )}
      {creating ? (
        <PrivateSession onExit={() => setCreating(false)} onCleanupFailure={() => setCleanupFailed(true)} />
      ) : <Home onCreate={() => setCreating(true)} />}
    </>
  )
}

function Home({ onCreate }: { onCreate: () => void }) {
  return (
    <main>
      <div className="cover">
        <header>
          <img src="/mark.svg" width="52" height="28" alt="" />
          {FixturePreview && <span>Invented test data · Test tones</span>}
        </header>
        <div className="title">
          <h1>Palat <i>Ke.</i></h1>
          <p>One goodbye. Two ways home.</p>
          <button className="create-story" onClick={onCreate}>
            Create your own <span aria-hidden="true">↗</span>
          </button>
        </div>
        <Threads />
      </div>
      {FixturePreview && (
        <Suspense fallback={<p role="status">Loading preview…</p>}>
          <FixturePreview />
        </Suspense>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
